import { redirect } from "next/navigation";

export default function DuelsRedirect() {
  redirect("/dashboard/community?tab=duels");
}
