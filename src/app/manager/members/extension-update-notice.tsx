import { Panel } from "@/components/ui/panel";

/**
 * What a team needs to know about extension 1.2.0. TrackMe cannot see who
 * updated or accepted a permission, so this never says that anyone did.
 */
export function ExtensionUpdateNotice() {
  return (
    <Panel id="extension-update" title="Browser extension 1.2.0">
      <ul className="list-disc space-y-1.5 pl-5 text-sm text-slate-600">
        <li>This version adds no new browser warning.</li>
        <li>An extension installed from a downloaded file doesn&apos;t update by itself. Members download it again.</li>
        <li>Members may need to connect again: they sign in to TrackMe and follow the prompt.</li>
        <li>
          Coming from a version before 1.1.0, the browser may ask to allow notifications.{" "}
          <strong className="font-medium text-slate-900">
            If it turned the extension off to ask, activity isn&apos;t tracked until they accept.
          </strong>
        </li>
        <li>Clocking in and out on TrackMe works either way.</li>
        <li>TrackMe can&apos;t see who has updated, so ask your members to check.</li>
      </ul>
    </Panel>
  );
}
