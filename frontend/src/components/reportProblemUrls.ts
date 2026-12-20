export const GITHUB_ISSUES_REPO = 'https://github.com/ccradle/finding-a-bed-tonight/issues';

export function buildReportProblemUrl(appVersion: string | null): string {
    const params = new URLSearchParams();
    params.set('template', 'report-a-problem.yml');
    params.set('labels', 'triage');
    if (appVersion) {
        params.set('fabt_version', appVersion);
    }
    return `${GITHUB_ISSUES_REPO}/new?${params.toString()}`;
}

export function buildIssueChooserUrl(): string {
    return `${GITHUB_ISSUES_REPO}/new/choose`;
}

export function buildIssuesIndexUrl(): string {
    return GITHUB_ISSUES_REPO;
}

/**
 * Returns true when the authenticated user's tenant has DV-policy
 * enabled AND a mailto fallback is available. Callers route to
 * {@code mailto:{resolvedEmail}} in this case instead of the GitHub URL.
 *
 * <p>If the tenant has DV-policy enabled but no mailto is available
 * (e.g., platform contact email unset), this returns false — the GitHub
 * URL stays, because the alternative (no link at all) hurts UX. The
 * mailto-injection guard (§7.8) catches the case where a hostile
 * tenant-email response value tries to inject query params.
 */
export function shouldRouteToMailto(
    dvPolicyEnabled: boolean | undefined,
    resolvedEmail: string | null
): boolean {
    return dvPolicyEnabled === true && !!resolvedEmail;
}
