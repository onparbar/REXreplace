"use client";

import { useEffect, useState } from "react";
import { Save } from "lucide-react";
import { MAX_STAFF_NOTES_LENGTH } from "@/lib/reservations/staff-notes";

export function StaffBookingNotes({ reservationId, disabled, onSaved, onSavingChange }: {
  reservationId: string;
  disabled: boolean;
  onSaved: () => void;
  onSavingChange: (saving: boolean) => void;
}) {
  const [notes, setNotes] = useState("");
  const [savedNotes, setSavedNotes] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/reservations/${reservationId}`, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not load notes");
        const body = await response.json();
        if (controller.signal.aborted) return;
        setSavedNotes(body.staffNotes ?? null);
        setNotes(body.staffNotes ?? "");
        setLoading(false);
        setError(null);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
          setError("Could not load notes. Try again.");
        }
      });
    return () => controller.abort();
  }, [reservationId, reload]);

  async function save() {
    setSaving(true);
    onSavingChange(true);
    setError(null);
    setSaved(false);
    try {
      const response = await fetch(`/api/reservations/${reservationId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ staffNotes: notes, expectedStaffNotes: savedNotes }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Could not save notes");
      setSavedNotes(body.staffNotes);
      setNotes(body.staffNotes ?? "");
      setSaved(true);
      onSaved();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not save notes");
    } finally {
      setSaving(false);
      onSavingChange(false);
    }
  }

  return <section className="singa-section staff-booking-notes">
    <h3>Staff notes</h3>
    <label className="field">
      <span>Notes (optional)</span>
      <textarea rows={4} maxLength={MAX_STAFF_NOTES_LENGTH} value={notes}
        disabled={loading || saving || disabled}
        onChange={(event) => { setNotes(event.target.value); setSaved(false); }}
        placeholder="Add a note for staff" />
    </label>
    <div className="panel-actions">
      <button type="button" className="btn secondary" onClick={save}
        disabled={loading || saving || disabled || (notes.trim() || null) === savedNotes}>
        <Save size={16} /> {saving ? "Saving..." : "Save notes"}
      </button>
      {error && <button type="button" className="btn secondary" disabled={saving || disabled}
        onClick={() => { setLoading(true); setReload((value) => value + 1); }}>Reload notes</button>}
    </div>
    {loading && <p className="section-note" role="status">Loading notes...</p>}
    {saved && <p className="section-note" role="status">Notes saved</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </section>;
}
