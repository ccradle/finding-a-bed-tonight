/**
 * In-app "What's new" entries (OpenSpec brand-refresh, design D8).
 *
 * One list, keyed by version. Text lives in the i18n files. Entries are static: they carry
 * no shelter data, so they read the same for users with and without DV access.
 *
 * To add an entry: append it here, add its title and body to en.json and es.json, and keep
 * the body to shipped behaviour only.
 */
export interface WhatsNewEntry {
  /** Stable id; dismissal is stored against it. Never reuse one. */
  id: string;
  /** Release that shipped the feature, "MAJOR.MINOR.PATCH". */
  version: string;
  /** Roles that see the entry. A user needs at least one. */
  roles: readonly string[];
  titleKey: string;
  bodyKey: string;
  /** Optional in-app link target and its label. */
  to?: string;
  linkKey?: string;
  /** Shown only when the chat build flag is on. */
  requiresChat?: boolean;
}

export const WHATS_NEW_ENTRIES: readonly WhatsNewEntry[] = [
  {
    id: 'bed-maintenance',
    version: '0.63.0',
    roles: ['COC_ADMIN'],
    titleKey: 'whatsNew.bedMaintenance.title',
    bodyKey: 'whatsNew.bedMaintenance.body',
    to: '/bed-maintenance',
    linkKey: 'whatsNew.bedMaintenance.link',
  },
  {
    id: 'chat-plain-questions',
    version: '0.66.0',
    roles: ['OUTREACH_WORKER', 'COORDINATOR'],
    titleKey: 'whatsNew.chat.title',
    bodyKey: 'whatsNew.chat.body',
    requiresChat: true,
  },
  {
    id: 'chat-capacity',
    version: '0.68.0',
    roles: ['COORDINATOR', 'COC_ADMIN'],
    titleKey: 'whatsNew.chatCapacity.title',
    bodyKey: 'whatsNew.chatCapacity.body',
    requiresChat: true,
  },
  {
    id: 'chat-surge',
    version: '0.68.0',
    roles: ['COC_ADMIN'],
    titleKey: 'whatsNew.chatSurge.title',
    bodyKey: 'whatsNew.chatSurge.body',
    requiresChat: true,
  },
  {
    id: 'counts-still-right',
    version: '0.69.0',
    roles: ['COORDINATOR'],
    titleKey: 'whatsNew.countsStillRight.title',
    bodyKey: 'whatsNew.countsStillRight.body',
  },
  {
    id: 'chat-shelter-rules',
    version: '0.69.0',
    roles: ['OUTREACH_WORKER'],
    titleKey: 'whatsNew.chatRules.title',
    bodyKey: 'whatsNew.chatRules.body',
    requiresChat: true,
  },
  {
    id: 'accepting-new-guests',
    version: '0.70.0',
    roles: ['COORDINATOR', 'COC_ADMIN'],
    titleKey: 'whatsNew.accepting.title',
    bodyKey: 'whatsNew.accepting.body',
  },
  {
    id: 'result-rules-on-cards',
    version: '0.70.0',
    roles: ['OUTREACH_WORKER'],
    titleKey: 'whatsNew.cardRules.title',
    bodyKey: 'whatsNew.cardRules.body',
  },
  {
    id: 'chat-everyday-tasks',
    version: '0.70.0',
    roles: ['OUTREACH_WORKER', 'COORDINATOR'],
    titleKey: 'whatsNew.chatEveryday.title',
    bodyKey: 'whatsNew.chatEveryday.body',
    requiresChat: true,
  },
];

function versionParts(v: string): number[] {
  return v.split('.').map((n) => Number.parseInt(n, 10) || 0);
}

/** Negative when a is older than b. */
export function compareVersions(a: string, b: string): number {
  const x = versionParts(a); const y = versionParts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** Entries a user with these roles may see, newest first. */
export function entriesForRoles(
  roles: readonly string[],
  opts: { chatEnabled: boolean },
  entries: readonly WhatsNewEntry[] = WHATS_NEW_ENTRIES,
): WhatsNewEntry[] {
  return entries
    .filter((e) => e.roles.some((r) => roles.includes(r)))
    .filter((e) => !e.requiresChat || opts.chatEnabled)
    .sort((a, b) => compareVersions(b.version, a.version));
}
