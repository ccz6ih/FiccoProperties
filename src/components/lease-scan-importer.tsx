"use client";

import { useMemo, useState, useTransition } from "react";
import { Button } from "@/components/ui";
import { uploadLeaseDocument } from "@/app/(admin)/admin/units/actions";

export type ScanUnit = { id: string; label: string; property: string; propertyId: string };
export type ScanProperty = { id: string; name: string };

/** One lease: the front page, optionally its back, and the home it belongs to. */
type Pair = {
  key: string;
  frontIndex: number;
  backIndex: number | null;
  frontThumb: string;
  backThumb: string | null;
  unitId: string;
  status: "" | "saving" | "done" | "error";
  message?: string;
};

const field =
  "w-full rounded-lg border border-clay-deep bg-white px-3 py-2 text-sm text-ink";

/** Render every page of a PDF to a small data-URL, just for the pairing UI. */
async function renderThumbs(file: File): Promise<string[]> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = `https://unpkg.com/pdfjs-dist@${pdfjs.version}/build/pdf.worker.min.mjs`;
  const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;

  const out: string[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const viewport = page.getViewport({ scale: 0.35 });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) continue;
    await page.render({ canvasContext: ctx, viewport }).promise;
    out.push(canvas.toDataURL("image/jpeg", 0.6));
  }
  return out;
}

export function LeaseScanImporter({
  properties,
  units,
}: {
  properties: ScanProperty[];
  units: ScanUnit[];
}) {
  const [propertyId, setPropertyId] = useState(properties[0]?.id ?? "");
  const [fronts, setFronts] = useState<File | null>(null);
  const [backs, setBacks] = useState<File | null>(null);
  const [reverseBacks, setReverseBacks] = useState(true);
  const [pairs, setPairs] = useState<Pair[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const scopedUnits = useMemo(
    () => units.filter((u) => u.propertyId === propertyId),
    [units, propertyId]
  );

  async function prepare() {
    if (!fronts) return;
    setBusy("Reading the scans…");
    try {
      const frontThumbs = await renderThumbs(fronts);
      const backThumbs = backs ? await renderThumbs(backs) : [];

      // Feeding a flipped stack back through a one-sided ADF produces the
      // backs in reverse order: the last lease comes out first. Undoing that
      // here is the whole reason this screen exists.
      const backOrder = backThumbs.map((_, i) =>
        reverseBacks ? backThumbs.length - 1 - i : i
      );

      const next: Pair[] = frontThumbs.map((thumb, i) => {
        const backIndex = i < backOrder.length ? backOrder[i] : null;
        return {
          key: `p${i}`,
          frontIndex: i,
          backIndex,
          frontThumb: thumb,
          backThumb: backIndex === null ? null : backThumbs[backIndex],
          // Deliberately NOT guessed. Filling these in from row order once put
          // 58 leases on the wrong homes: a stack that looks sorted rarely is,
          // it had duplicates and reprints in it, and a pre-filled dropdown
          // gets accepted rather than read. The thumbnail is right there — the
          // unit number has to come off the page.
          unitId: "",
          status: "",
        };
      });
      setPairs(next);
    } catch {
      setBusy(null);
      window.alert("Could not read that PDF. Is it a scanned PDF?");
      return;
    }
    setBusy(null);
  }

  /** Build a real 2-page PDF by copying the original pages — no re-encoding. */
  async function buildPdf(pair: Pair, label: string): Promise<File> {
    const { PDFDocument } = await import("pdf-lib");
    const out = await PDFDocument.create();

    const frontDoc = await PDFDocument.load(await fronts!.arrayBuffer());
    const [f] = await out.copyPages(frontDoc, [pair.frontIndex]);
    out.addPage(f);

    if (backs && pair.backIndex !== null) {
      const backDoc = await PDFDocument.load(await backs.arrayBuffer());
      const [b] = await out.copyPages(backDoc, [pair.backIndex]);
      out.addPage(b);
    }

    const bytes = await out.save();
    return new File([new Uint8Array(bytes)], `${label}.pdf`, { type: "application/pdf" });
  }

  function uploadAll() {
    start(async () => {
      for (const pair of pairs) {
        if (!pair.unitId || pair.status === "done") continue;
        setPairs((p) =>
          p.map((x) => (x.key === pair.key ? { ...x, status: "saving" } : x))
        );

        const unit = units.find((u) => u.id === pair.unitId);
        // The source page goes in the label so a misfiling can be traced back
        // to the page it came from rather than guessed at afterwards.
        const label = `Signed lease — ${unit?.label ?? "unit"} (scan p${pair.frontIndex + 1})`;
        try {
          const file = await buildPdf(pair, label.replace(/[^\w -]/g, ""));
          const fd = new FormData();
          fd.set("unit_id", pair.unitId);
          fd.set("label", label);
          fd.set("category", "lease");
          fd.set("file", file);
          const res = await uploadLeaseDocument({ ok: false }, fd);
          setPairs((p) =>
            p.map((x) =>
              x.key === pair.key
                ? {
                    ...x,
                    status: res.ok ? "done" : "error",
                    message: res.ok ? undefined : res.error,
                  }
                : x
            )
          );
        } catch {
          setPairs((p) =>
            p.map((x) =>
              x.key === pair.key
                ? { ...x, status: "error", message: "Could not build that PDF." }
                : x
            )
          );
        }
      }
    });
  }

  const ready = pairs.filter((p) => p.unitId && p.status !== "done").length;
  const done = pairs.filter((p) => p.status === "done").length;
  const assigned = new Set(pairs.filter((p) => p.unitId).map((p) => p.unitId));
  const duplicate = pairs.filter(
    (p) => p.unitId && pairs.filter((o) => o.unitId === p.unitId).length > 1
  ).length;

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-clay bg-white p-6">
        <h2 className="mb-1 font-display text-lg font-semibold text-ink">
          1. Load the two scans
        </h2>
        <p className="mb-4 text-sm text-ink-soft">
          Scan every front in one pass, flip the whole stack, scan every back in a second
          pass. Load both files here and the backs get re-paired with their fronts.
        </p>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block space-y-1">
            <span className="text-xs font-medium uppercase tracking-wide text-ink-faint">
              Community
            </span>
            <select
              value={propertyId}
              onChange={(e) => setPropertyId(e.target.value)}
              className={field}
            >
              {properties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-end gap-2 pb-2 text-sm text-ink">
            <input
              type="checkbox"
              checked={reverseBacks}
              onChange={(e) => setReverseBacks(e.target.checked)}
              className="h-4 w-4 rounded border-clay-deep accent-pine"
            />
            Backs are in reverse order (normal after flipping the stack)
          </label>
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <label className="block space-y-1">
            <span className="text-xs font-medium uppercase tracking-wide text-ink-faint">
              Fronts (PDF)
            </span>
            <input
              type="file"
              accept="application/pdf"
              onChange={(e) => setFronts(e.target.files?.[0] ?? null)}
              className={field}
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium uppercase tracking-wide text-ink-faint">
              Backs (PDF, optional)
            </span>
            <input
              type="file"
              accept="application/pdf"
              onChange={(e) => setBacks(e.target.files?.[0] ?? null)}
              className={field}
            />
          </label>
        </div>

        <div className="mt-4 flex items-center gap-3">
          <Button type="button" variant="primary" onClick={prepare} disabled={!fronts || !!busy}>
            {busy ?? "Pair them up"}
          </Button>
          {pairs.length > 0 && (
            <span className="text-sm text-ink-soft">
              {pairs.length} {pairs.length === 1 ? "lease" : "leases"} found
            </span>
          )}
        </div>
      </div>

      {pairs.length > 0 && (
        <div className="rounded-2xl border border-clay bg-white p-6">
          <h2 className="mb-1 font-display text-lg font-semibold text-ink">
            2. Check each one, then upload
          </h2>
          <p className="mb-4 text-sm text-ink-soft">
            Read the unit number off each thumbnail and pick its home. Nothing is pre-filled on
            purpose — a stack that looks sorted usually isn&apos;t, and reprints and duplicates
            sit in the middle of it. Anything left as &ldquo;skip&rdquo; is not uploaded.
          </p>
          <p className="mb-4 rounded-lg border border-clay bg-cream px-4 py-2 text-sm text-ink-soft">
            {pairs.filter((p) => !p.unitId && p.status !== "done").length} of {pairs.length} still
            need a home.
          </p>

          {duplicate > 0 && (
            <p className="mb-4 rounded-lg border border-terracotta/40 bg-terracotta-soft px-4 py-2 text-sm text-terracotta-dark">
              {duplicate} rows point at the same home. Check those before uploading — the guess
              runs out when there are more scans than units.
            </p>
          )}

          <ul className="space-y-3">
            {pairs.map((p, i) => (
              <li
                key={p.key}
                className="flex items-center gap-4 rounded-xl border border-clay p-3"
              >
                <span className="w-6 text-sm text-ink-faint">{i + 1}</span>
                <div className="flex gap-1.5">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={p.frontThumb}
                    alt={`Lease ${i + 1} front`}
                    className="h-24 w-auto rounded border border-clay"
                  />
                  {p.backThumb && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={p.backThumb}
                      alt={`Lease ${i + 1} back`}
                      className="h-24 w-auto rounded border border-clay"
                    />
                  )}
                </div>
                <div className="flex-1">
                  <select
                    value={p.unitId}
                    onChange={(e) =>
                      setPairs((all) =>
                        all.map((x) =>
                          x.key === p.key ? { ...x, unitId: e.target.value } : x
                        )
                      )
                    }
                    className={field}
                  >
                    <option value="">— skip this one —</option>
                    {scopedUnits.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.label}
                      </option>
                    ))}
                  </select>
                  {p.status === "done" && (
                    <p className="mt-1 text-xs font-medium text-pine">Uploaded ✓</p>
                  )}
                  {p.status === "saving" && (
                    <p className="mt-1 text-xs text-ink-soft">Uploading…</p>
                  )}
                  {p.status === "error" && (
                    <p className="mt-1 text-xs text-terracotta-dark">
                      {p.message ?? "Failed."}
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ul>

          <div className="mt-5 flex items-center gap-3 border-t border-clay pt-5">
            <Button
              type="button"
              variant="primary"
              onClick={uploadAll}
              disabled={pending || ready === 0}
            >
              {pending ? "Uploading…" : `Upload ${ready} to their homes`}
            </Button>
            {done > 0 && (
              <span className="text-sm font-medium text-pine">
                {done} uploaded · {assigned.size} homes covered
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
