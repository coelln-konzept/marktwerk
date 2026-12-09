import { getTranslations } from "next-intl/server";
import { Panel, PanelBody } from "@/components/ui/panel";
import { getActor } from "@/server/actor";
import {
  canReadDocuments,
  canWriteDocuments,
  listLinkedDocuments,
} from "@/server/queries/documents";
import type { DocumentLinkKey } from "@/server/services/documents";
import { DocumentList } from "./document-list";
import { DocumentUpload } from "./upload";

/** What gets filed on an Ort or a vehicle: contracts, notices, plans and photos, anything else. */
export const RECORD_DOCUMENT_KINDS = ["other", "contract", "permit", "photo", "invoice"] as const;

/**
 * "Dokumente" panel of a record page (Ort, vehicle …): the files linked through one `document` column with
 * "Bearbeiten"/"Entfernen", and the upload for people with the write grant of that link. Nothing for roles that
 * may not read that kind of document. `readOnly` hides the upload (an archived record).
 */
export async function RecordDocuments({
  linkKey,
  id,
  empty,
  readOnly = false,
}: {
  linkKey: DocumentLinkKey;
  id: string;
  /** The empty-state sentence (what belongs here). */
  empty: string;
  readOnly?: boolean;
}) {
  const actor = await getActor();
  if (!canReadDocuments(actor, linkKey)) return null;
  const t = await getTranslations("documents.record");
  const documents = (await listLinkedDocuments(actor, linkKey, [id])).get(id) ?? [];
  const canWrite = canWriteDocuments(actor, linkKey) && !readOnly;
  const titleId = `documents-${linkKey}`;
  return (
    <Panel title={t("title")} titleId={titleId} meta={documents.length || undefined}>
      <PanelBody className="flex flex-col gap-4">
        {documents.length === 0 ? (
          <p className="m-0 text-muted-foreground">{empty}</p>
        ) : (
          <DocumentList documents={documents} canWrite={canWrite} />
        )}
        {canWrite && (
          <DocumentUpload
            link={{ [linkKey]: id }}
            kinds={RECORD_DOCUMENT_KINDS}
            kindLabel={t("kind")}
            label={t("add")}
          />
        )}
      </PanelBody>
    </Panel>
  );
}
