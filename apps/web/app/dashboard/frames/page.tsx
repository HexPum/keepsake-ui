import type { Metadata } from "next";
import { FramesView } from "@/components/dashboard/dense/frames/FramesView";
import { useTranslation } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  // oxlint-disable-next-line rules-of-hooks
  const { t } = await useTranslation();
  return {
    title: `${t("frames.title")} | Karakeep`,
  };
}

export default function FramesPage() {
  return <FramesView />;
}
