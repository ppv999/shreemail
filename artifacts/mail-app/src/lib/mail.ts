import { format, isSameYear, isToday, isTomorrow } from 'date-fns';
import type {
  Email,
  EmailUpdate,
  ListEmailsCategory,
  ListEmailsParams,
  ListEmailsView,
  MailboxSummary,
} from '@workspace/api-client-react';

/** Folders you can go to. "all" is only used by search. */
export type View = Exclude<ListEmailsView, 'all'>;
export type Category = ListEmailsCategory;

export const VIEWS: { id: View; label: string; chord: string }[] = [
  { id: 'inbox', label: 'Inbox', chord: 'i' },
  { id: 'starred', label: 'Starred', chord: 's' },
  { id: 'snoozed', label: 'Reminders', chord: 'h' },
  { id: 'sent', label: 'Sent', chord: 't' },
  { id: 'done', label: 'Done', chord: 'e' },
  { id: 'trash', label: 'Trash', chord: '#' },
];

export const viewLabel = (view: View) =>
  VIEWS.find((v) => v.id === view)?.label ?? 'Inbox';

export const isSnoozed = (email: Email) =>
  !!email.snoozedUntil && new Date(email.snoozedUntil).getTime() > Date.now();

const inInbox = (email: Email) => email.folder === 'inbox' && !isSnoozed(email);

/** Mirrors the server's view rules so changes can land before it answers. */
export function belongs(email: Email, params: ListEmailsParams): boolean {
  if (params.q) {
    const text = [
      email.fromName,
      email.fromEmail,
      email.toEmail,
      email.subject,
      email.body,
    ]
      .join('\n')
      .toLowerCase();
    if (!text.includes(params.q.toLowerCase())) return false;
  }
  switch (params.view) {
    case 'inbox':
      return (
        inInbox(email) &&
        (!params.category || email.category === params.category)
      );
    case 'starred':
      return email.starred && email.folder !== 'trash';
    case 'snoozed':
      return isSnoozed(email) && email.folder !== 'trash';
    case 'all':
      return email.folder !== 'trash';
    default:
      return email.folder === params.view;
  }
}

export function patchSummary(
  summary: MailboxSummary,
  before: Email,
  after: Email,
): MailboxSummary {
  const delta = (test: (e: Email) => boolean) =>
    Number(test(after)) - Number(test(before));
  const bump = (n: number, test: (e: Email) => boolean) =>
    Math.max(0, n + delta(test));
  return {
    inboxUnread: bump(summary.inboxUnread, (e) => inInbox(e) && !e.read),
    importantCount: bump(
      summary.importantCount,
      (e) => inInbox(e) && e.category === 'important',
    ),
    otherCount: bump(
      summary.otherCount,
      (e) => inInbox(e) && e.category === 'other',
    ),
    starredCount: bump(
      summary.starredCount,
      (e) => e.starred && e.folder !== 'trash',
    ),
    snoozedCount: bump(
      summary.snoozedCount,
      (e) => isSnoozed(e) && e.folder !== 'trash',
    ),
  };
}

/** The fields needed to put `email` back the way it was before `patch`. */
export function inverse(email: Email, patch: EmailUpdate): EmailUpdate {
  const back: EmailUpdate = {};
  if (patch.folder !== undefined) back.folder = email.folder;
  if (patch.read !== undefined) back.read = email.read;
  if (patch.starred !== undefined) back.starred = email.starred;
  if (patch.snoozedUntil !== undefined) back.snoozedUntil = email.snoozedUntil;
  return back;
}

export type ActionId =
  | 'done'
  | 'snooze'
  | 'star'
  | 'unread'
  | 'reply'
  | 'forward'
  | 'trash'
  | 'inbox';

export function can(action: ActionId, email: Email): boolean {
  switch (action) {
    case 'done':
      return email.folder === 'inbox';
    case 'snooze':
      return email.folder === 'inbox' || email.folder === 'done';
    case 'trash':
      return email.folder !== 'trash';
    case 'inbox':
      return (
        email.folder === 'done' || email.folder === 'trash' || isSnoozed(email)
      );
    default:
      return true;
  }
}

export function listTime(iso: string): string {
  const date = new Date(iso);
  if (isToday(date)) return format(date, 'HH:mm');
  if (Date.now() - date.getTime() < 6 * 864e5 && date.getTime() < Date.now())
    return format(date, 'EEE');
  return format(date, isSameYear(date, new Date()) ? 'd MMM' : 'd MMM yyyy');
}

export const fullTime = (iso: string) =>
  format(new Date(iso), "EEEE d MMMM yyyy 'at' HH:mm");

export function untilTime(iso: string): string {
  const date = new Date(iso);
  if (isToday(date)) return format(date, "'today' HH:mm");
  if (isTomorrow(date)) return format(date, "'tomorrow' HH:mm");
  return format(date, 'EEE d MMM, HH:mm');
}

/** A reminder that has come due and is back in the inbox. */
export const isReturned = (email: Email) =>
  email.folder === 'inbox' && !!email.snoozedUntil && !isSnoozed(email);

/** Due reminders lead the inbox; upcoming ones are listed soonest first. */
export function arrange(emails: Email[], view: ListEmailsView): Email[] {
  const time = (iso: string | null) => (iso ? new Date(iso).getTime() : 0);
  // Snapshots and search results already arrive newest first.
  if(view!=='snoozed' && (view!=='inbox'||!emails.some(isReturned)))return emails;
  return [...emails].sort((a, b) => {
    if (view === 'snoozed') return time(a.snoozedUntil) - time(b.snoozedUntil);
    if (view === 'inbox') {
      const due =
        (isReturned(b) ? time(b.snoozedUntil) : 0) -
        (isReturned(a) ? time(a.snoozedUntil) : 0);
      if (due) return due;
    }
    return time(b.receivedAt) - time(a.receivedAt);
  });
}

export interface Draft {
  toEmail: string;
  subject: string;
  body: string;
}

export type InlineKind = 'reply' | 'forward';

const prefixed = (prefix: 'Re' | 'Fwd', subject: string) =>
  (new RegExp(`^${prefix}:`, 'i').test(subject)
    ? subject
    : `${prefix}: ${subject}`
  ).slice(0, 300);

/** The starting fields for a reply or forward, and the text quoted under it. */
export function inlineDraft(
  kind: InlineKind,
  email: Email,
): { draft: Draft; quote: string } {
  const when = format(new Date(email.receivedAt), 'd MMM yyyy, HH:mm');
  const original = email.body.slice(0, 14000);
  if (kind === 'forward')
    return {
      draft: { toEmail: '', subject: prefixed('Fwd', email.subject), body: '' },
      quote: [
        'Forwarded message',
        `From: ${email.fromName} <${email.fromEmail}>`,
        `Date: ${when}`,
        `Subject: ${email.subject}`,
        `To: ${email.toEmail}`,
        '',
        original,
      ].join('\n'),
    };
  return {
    draft: {
      toEmail: email.folder === 'sent' ? email.toEmail : email.fromEmail,
      subject: prefixed('Re', email.subject),
      body: '',
    },
    quote: `On ${when}, ${email.fromName} wrote:\n${original
      .split('\n')
      .map((line) => `> ${line}`)
      .join('\n')
      .slice(0, 15000)}`,
  };
}

export const correspondent = (email: Email) =>
  email.folder === 'sent' ? `To ${email.toEmail}` : email.fromName;

/** Where a search result lives, when that is not simply the inbox. */
export const placeOf = (email: Email) =>
  isSnoozed(email)
    ? 'Reminders'
    : email.folder === 'inbox'
      ? null
      : viewLabel(email.folder);
