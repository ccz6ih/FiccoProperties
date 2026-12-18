"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui";
import {
  signAgreementAsLandlord,
  signAgreementOnDevice,
  recordPaperSignature,
  emailAgreementForSigning,
  type AgreementState,
} from "@/app/(admin)/admin/agreements/actions";
import { signAgreementByLink } from "@/app/sign/[token]/actions";
import { LANDLORD_ATTESTATION, RESIDENT_ATTESTATION } from "@/lib/agreements";
import type { EmailActionState } from "@/lib/action-state";

const initial: AgreementState = { ok: false };
type SignAction = (prev: AgreementState, form: FormData) => Promise<AgreementState>;
const input =
  "w-full rounded-lg border border-clay-deep bg-white px-3 py-2.5 text-base text-ink focus:border-pine focus:outline-none focus:ring-2 focus:ring-pine/30";

/** Sign for 38th Ave Properties: typed full name + the box. */
export function AgreementLandlordSign({ id, defaultName }: { id: string; defaultName: string }) {
  const [state, action, pending] = useActionState(signAgreementAsLandlord, initial);
  if (state.ok) return <p className="text-base font-medium text-pine">Signed ✓</p>;
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="id" value={id} />
      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-ink">Your full name</span>
        <input name="signed_name" defaultValue={defaultName} required className={input} autoComplete="name" />
      </label>
      <label className="flex items-start gap-2.5 text-sm text-ink-soft">
        <input type="checkbox" name="attest" required className="mt-1 h-4 w-4 accent-pine" />
        <span>{LANDLORD_ATTESTATION}</span>
      </label>
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={pending}>{pending ? "Signing…" : "Sign the agreement"}</Button>
        {state.error && <span className="text-sm text-terracotta-dark">{state.error}</span>}
      </div>
    </form>
  );
}

/**
 * Hand the phone over: they print their name, sign with a finger, tick the box.
 * After each signature the pad resets so the next person can sign.
 */
export function AgreementSignaturePad({ id }: { id: string }) {
  const [round, setRound] = useState(0);
  return (
    <PadForm
      key={round}
      signAction={signAgreementOnDevice}
      hidden={{ id }}
      thanks="Signed ✓ Thank you. Please hand the phone back."
      onDone={() => setRound((r) => r + 1)}
    />
  );
}

/** The same pad on the page a household opens from their email. */
export function AgreementLinkPad({ token }: { token: string }) {
  const [round, setRound] = useState(0);
  return (
    <PadForm
      key={round}
      signAction={signAgreementByLink}
      hidden={{ token }}
      thanks="Signed ✓ Thank you. Your signature is on the agreement above. If someone else needs to sign, they can sign here too."
      onDone={() => setRound((r) => r + 1)}
    />
  );
}

function PadForm({
  signAction,
  hidden,
  thanks,
  onDone,
}: {
  signAction: SignAction;
  hidden: Record<string, string>;
  thanks: string;
  onDone: () => void;
}) {
  const [state, action, pending] = useActionState(signAction, initial);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [png, setPng] = useState("");

  const inked = useRef(false);

  // Size the canvas to its box at the device's pixel density, so the line is
  // crisp on a phone and the saved image matches what they drew. The pad sits
  // in a panel that starts closed (0×0), so this runs whenever the box changes
  // size — but never once they've started, since resizing wipes the drawing.
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const setup = () => {
      if (inked.current) return;
      const { width, height } = c.getBoundingClientRect();
      if (width === 0 || height === 0) return;
      const ratio = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
      c.width = Math.round(width * ratio);
      c.height = Math.round(height * ratio);
      const ctx = c.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.lineWidth = 2.4;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = "#1f2a44";
    };
    setup();
    const ro = new ResizeObserver(setup);
    ro.observe(c);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!state.ok) return;
    // Show the thank-you, then reset the pad for the next person.
    const t = setTimeout(onDone, 2500);
    return () => clearTimeout(t);
  }, [state.ok, onDone]);

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = true;
    last.current = point(e);
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current || !last.current) return;
    const ctx = e.currentTarget.getContext("2d");
    if (!ctx) return;
    const p = point(e);
    ctx.beginPath();
    ctx.moveTo(last.current.x, last.current.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    last.current = p;
    inked.current = true;
  };
  const up = () => {
    if (!drawing.current) return;
    drawing.current = false;
    last.current = null;
    setPng(canvasRef.current?.toDataURL("image/png") ?? "");
  };
  const clear = () => {
    const c = canvasRef.current;
    const ctx = c?.getContext("2d");
    if (c && ctx) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.restore();
    }
    inked.current = false;
    setPng("");
  };

  if (state.ok) {
    return (
      <p className="rounded-xl bg-pine/10 px-4 py-6 text-center text-lg font-medium text-pine">
        {thanks}
      </p>
    );
  }

  return (
    <form action={action} className="space-y-3">
      {Object.entries(hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <input type="hidden" name="signature" value={png} />
      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-ink">Print your full name (first and last)</span>
        <input name="signed_name" required className={input} autoComplete="off" />
      </label>
      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-ink">You are signing as</span>
        <select name="role" className={input} defaultValue="resident">
          <option value="resident">A resident of this home</option>
          <option value="owner">The vehicle&apos;s owner (not a resident)</option>
        </select>
      </label>
      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-sm font-medium text-ink">Sign here with your finger</span>
          <button type="button" onClick={clear} className="text-sm font-medium text-pine hover:underline">
            Clear
          </button>
        </div>
        <canvas
          ref={canvasRef}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          onPointerLeave={up}
          className="h-40 w-full touch-none rounded-xl border-2 border-dashed border-clay-deep bg-white"
          aria-label="Signature box"
        />
      </div>
      <label className="flex items-start gap-2.5 text-sm text-ink-soft">
        <input type="checkbox" name="attest" required className="mt-1 h-4 w-4 accent-pine" />
        <span>{RESIDENT_ATTESTATION}</span>
      </label>
      <div className="flex items-center gap-3">
        <Button type="submit" size="lg" disabled={pending || !png}>
          {pending ? "Saving…" : "Sign"}
        </Button>
        {state.error && <span className="text-sm text-terracotta-dark">{state.error}</span>}
      </div>
    </form>
  );
}

/** They signed the printed copy: who, when, and a photo of the signed page. */
export function AgreementPaperSign({ id, today }: { id: string; today: string }) {
  const [state, action, pending] = useActionState(recordPaperSignature, initial);
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.ok) formRef.current?.reset();
  }, [state]);

  return (
    <form ref={formRef} action={action} className="space-y-3">
      <input type="hidden" name="id" value={id} />
      <p className="text-sm text-ink-soft">
        Type the names exactly as they printed them on the paper.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1.5">
          <span className="text-sm font-medium text-ink">Resident who signed</span>
          <input name="name_1" className={input} autoComplete="off" />
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium text-ink">Second resident (if they signed)</span>
          <input name="name_2" className={input} autoComplete="off" />
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium text-ink">Vehicle owner, if not a resident</span>
          <input name="owner_name" className={input} autoComplete="off" />
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium text-ink">Date they signed</span>
          <input name="signed_on" type="date" defaultValue={today} required className={input} />
        </label>
      </div>
      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-ink">Photo or scan of the signed page</span>
        <input
          name="file"
          type="file"
          accept="image/*,application/pdf"
          className="block w-full text-sm text-ink-soft file:mr-3 file:rounded-full file:border-0 file:bg-sand file:px-4 file:py-2 file:text-sm file:font-medium file:text-ink"
        />
        <span className="block text-xs text-ink-faint">Kept with this home&apos;s documents. Not shown to residents.</span>
      </label>
      <div className="flex items-center gap-3">
        <Button type="submit" variant="outline" disabled={pending}>{pending ? "Saving…" : "Record the signed paper"}</Button>
        {state.ok && <span className="text-sm font-medium text-pine">Recorded ✓</span>}
        {state.error && <span className="text-sm text-terracotta-dark">{state.error}</span>}
      </div>
    </form>
  );
}

/**
 * Email the household a private link to read and sign. "Send me a test first"
 * sends the identical email to you, so you can see exactly what they'll get.
 */
export function AgreementEmailForm({ id, defaultEmail }: { id: string; defaultEmail: string }) {
  const [state, action, pending] = useActionState(emailAgreementForSigning, { ok: false } as EmailActionState);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="id" value={id} />
      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-ink">Their email address</span>
        <input name="email" type="email" defaultValue={defaultEmail} required className={input} autoComplete="off" />
      </label>
      <p className="text-sm text-ink-soft">
        They get a short email with a button. It opens this agreement on their phone, and each person signs with a
        finger. You&apos;ll get an email when they do. Once it&apos;s sent, the wording can&apos;t be changed.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" name="mode" value="test" variant="outline" disabled={pending}>
          Send me a test first
        </Button>
        <Button type="submit" name="mode" value="send" disabled={pending}>
          {pending ? "Sending…" : "Send it to them"}
        </Button>
      </div>
      {state.ok && <p className="text-sm font-medium text-pine">Sent to {state.sentTo} ✓</p>}
      {state.error && <p className="text-sm text-terracotta-dark">{state.error}</p>}
    </form>
  );
}
