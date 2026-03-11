import { redirect } from "next/navigation";

export default function CompareRedirect() {
  redirect("/dashboard/analytics?tab=compare");
}
