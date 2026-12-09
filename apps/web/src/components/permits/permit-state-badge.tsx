import type { PermitCategory, PermitStatus } from "@marktwerk/core";
import { TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { StatusBadge } from "@/components/ui/status-badge";
import { PERMIT_STATUS_STYLE, permitStatusKey } from "@/lib/permit-status";

export function PermitStateBadge({
  status,
  category = "city",
}: {
  status: PermitStatus;
  category?: PermitCategory;
}) {
  const t = useTranslations("permitStatus");
  const { tone, icon } = PERMIT_STATUS_STYLE[status];
  return (
    <StatusBadge tone={tone} icon={icon}>
      {t(permitStatusKey(status, category))}
    </StatusBadge>
  );
}

export function DatesChangedBadge() {
  const t = useTranslations("permitStatus");
  return (
    <StatusBadge tone="warn" icon={TriangleAlert}>
      {t("datesChanged")}
    </StatusBadge>
  );
}
