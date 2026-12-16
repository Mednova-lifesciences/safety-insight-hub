import { createFileRoute, redirect } from "@tanstack/react-router";
import { STAFF_SIGN_IN_PATH } from "@/lib/auth-portal";

export const Route = createFileRoute("/")({
  beforeLoad: () => {
    throw redirect({ to: STAFF_SIGN_IN_PATH, replace: true });
  },
});
