import { redirect } from "next/navigation";

export default function ShareRedirect() {
  redirect("/dashboard/settings?tab=share-export");
}
