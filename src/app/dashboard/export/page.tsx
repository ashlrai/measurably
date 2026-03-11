import { redirect } from "next/navigation";

export default function ExportRedirect() {
  redirect("/dashboard/settings?tab=share-export");
}
