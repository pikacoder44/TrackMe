import Link from "next/link";

/**
 * Why a manager can't approve extra work for themselves, and who can. The rule
 * itself is enforced by the database (`own_entry`); this only explains it.
 */
export function SelfApprovalNote({
  otherManagers,
  linkToPage = false,
}: {
  otherManagers: { userId: string; name: string }[];
  /** Off on the manager's own page: the link would only reach someone else's. */
  linkToPage?: boolean;
}) {
  if (otherManagers.length === 0) {
    return (
      <p className="text-sm text-slate-700">
        You can&apos;t approve your own extra shift or extra time, and this team has no other manager who can. Ask your
        admin to add a second manager. Until then you can&apos;t clock in on a day without a planned shift.
      </p>
    );
  }
  const names = otherManagers.map((m) => m.name).join(" or ");
  return (
    <div className="space-y-1 text-sm text-slate-700">
      <p>{`You can't approve your own extra shift or extra time. Ask ${names} to do it on your page.`}</p>
      {linkToPage && (
        <ul>
          {otherManagers.map((m) => (
            <li key={m.userId}>
              <Link href={`/manager/members/${m.userId}`} className="font-medium text-slate-900 underline">
                {`Approve for ${m.name}`}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
