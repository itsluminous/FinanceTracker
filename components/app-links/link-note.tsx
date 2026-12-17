'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Info } from 'lucide-react';
import { t, type MessageKey } from '@/lib/i18n';
import { PAGES } from '@/lib/routes';

/** The only `?link=` values Home reads. Anything else shows nothing. */
const NOTES: Record<string, MessageKey> = { 'bad-date': 'link.badDate', unknown: 'link.unknown' };

function noteFor(value: string | null): MessageKey | null {
  return value !== null && Object.hasOwn(NOTES, value) ? NOTES[value] : null;
}

/**
 * A short note on Home when a link could not open what it named: a date that is not a real day, or
 * a page the app does not have. The address goes back to plain Home, so a reload shows no note.
 */
export function LinkNote() {
  // useSearchParams needs a Suspense boundary in the static export, as on Day-wise and Member.
  return (
    <Suspense fallback={null}>
      <LinkNoteInner />
    </Suspense>
  );
}

function LinkNoteInner() {
  const router = useRouter();
  // Read the router's query, not window.location: on a client-side redirect to Home (from Day-wise
  // or the not-found page) the browser address still holds the old page while Home first renders.
  const params = useSearchParams();
  const [asked] = useState<MessageKey | null>(() => noteFor(params.get('link')));
  // The region mounts empty and the note goes in after, so screen readers announce it.
  const [note, setNote] = useState<MessageKey | null>(null);

  useEffect(() => {
    if (!asked) return;
    const id = window.setTimeout(() => setNote(asked), 0);
    return () => window.clearTimeout(id);
  }, [asked]);

  useEffect(() => {
    if (asked) router.replace(PAGES.home, { scroll: false });
  }, [asked, router]);

  return (
    // Never display:none: a hidden live region drops out of the accessibility tree and misses the note.
    <div role="status" className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
      {note && (
        <p className="mt-4 flex items-center gap-2 rounded-lg border border-border bg-muted p-3 text-sm">
          <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
          {t(note)}
        </p>
      )}
    </div>
  );
}
