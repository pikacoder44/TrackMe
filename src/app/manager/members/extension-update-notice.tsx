import { Panel } from "@/components/ui/panel";

/**
 * What a team needs to know about extension 1.1.1. TrackMe cannot see whether
 * someone accepted the permission, so this never says that they did.
 */
export function ExtensionUpdateNotice() {
  return (
    <Panel id="extension-update" title="Browser extension 1.1.1">
      <ul className="list-disc space-y-1.5 pl-5 text-sm text-slate-600">
        <li>It asks for a new browser permission: notifications, to tell members when a shift is about to end or has ended.</li>
        <li>
          After updating, members may need to accept it, in the browser&apos;s prompt or on its extensions page.{" "}
          <strong className="font-medium text-slate-900">
            If the browser turned the extension off to ask, activity isn&apos;t tracked until they accept.
          </strong>
        </li>
        <li>Blocking the notifications themselves doesn&apos;t stop activity tracking.</li>
        <li>Clocking in and out on TrackMe works either way.</li>
        <li>TrackMe can&apos;t see who has accepted, so ask your members to check.</li>
      </ul>
    </Panel>
  );
}
