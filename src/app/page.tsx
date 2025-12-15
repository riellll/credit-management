import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import PDFUploadForm from "@/components/pdf-upload-form";
import SignOutButton from "@/components/sign-out-button";
import { redirect } from "next/navigation";

export default async function Home() {
  // Get session on the server
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  // Check authentication
  if (!session) {
    redirect("/login");
  }

  return (
    <div className="font-sans min-h-screen p-8 sm:p-20">
      <div className="flex justify-between items-center mb-6 max-w-4xl">
        <div>
          <h1 className="text-xl font-semibold">
            Welcome, {session.user?.name || session.user?.email}
          </h1>
          <p className="text-sm text-gray-600">{session.user?.email}</p>
        </div>
        <SignOutButton />
      </div>

      <PDFUploadForm userId={session.user.id} />
    </div>
  );
}
