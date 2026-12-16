export function isAssignedToUser(
  assignee: string | undefined,
  user: { name?: string | undefined; email?: string | undefined } | null | undefined,
): boolean {
  const assignedName = assignee?.trim().toLowerCase();
  if (!assignedName || !user) return false;

  const identities = [user.name, user.email?.split("@")[0]];
  return identities.some((identity) => identity?.trim().toLowerCase() === assignedName);
}
