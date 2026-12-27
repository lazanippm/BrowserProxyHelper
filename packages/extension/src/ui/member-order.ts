import type { MemberView } from '../messaging/index.ts';

/** Groups stay on top, because they choose among the others. Nodes that cannot help come last. */
function rank(member: MemberView): number {
  if (member.kind === 'group') return 0;
  if (member.kind === 'builtin') return 5;
  if (!member.usable) return 4;
  if (member.delay === undefined) return 2;
  return member.delay === null ? 3 : 1;
}

/** Put the fastest nodes first. Nodes without a result keep the order of the profile. */
export function byLatency(members: readonly MemberView[]): MemberView[] {
  return [...members].sort(
    (a, b) => rank(a) - rank(b) || (rank(a) === 1 ? a.delay! - b.delay! : 0),
  );
}
