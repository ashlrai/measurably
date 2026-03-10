import type { Metadata } from "next";
import SignUpForm from "./signup-form";

export const metadata: Metadata = {
  title: "Sign Up",
  description: "Create your free Measurably account and start tracking your AI effectiveness.",
};

export default function SignUpPage() {
  return <SignUpForm />;
}
