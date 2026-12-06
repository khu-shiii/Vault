import { redirect } from "next/navigation";

export default function SignupRedirectPage({
  searchParams,
}: {
  searchParams?: { invite?: string };
}) {
  const invite = searchParams?.invite;
  redirect(invite ? `/register?invite=${encodeURIComponent(invite)}` : "/register");
}
