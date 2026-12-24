import type { Metadata } from "next";
import { DenseNotificationsView } from "@/components/dashboard/dense/notifications/DenseNotificationsView";
import { useTranslation } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  // oxlint-disable-next-line rules-of-hooks
  const { t } = await useTranslation();
  return {
    title: `${t("notices.title")} | Karakeep`,
  };
}

export default function NotificationsPage() {
  return <DenseNotificationsView />;
}
