import type { Metadata } from "next";
import LoginForm from "./login-form";

export const metadata: Metadata = {
  title: "Sign In",
  description: "Sign in to your Measurably account to track and improve your AI prompting skills.",
};

export default function LoginPage() {
  return <LoginForm />;
}
