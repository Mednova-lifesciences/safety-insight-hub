import { createFileRoute, redirect } from "@tanstack/react-router";
import { ADMIN_SIGN_IN_PATH } from "@/lib/auth-portal";

export const Route = createFileRoute("/")({
  beforeLoad: () => {
    throw redirect({ to: ADMIN_SIGN_IN_PATH, replace: true });
  },
});
