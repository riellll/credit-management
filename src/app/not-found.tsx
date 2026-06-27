import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <div className="font-sans min-h-screen p-8 sm:p-20 flex items-center justify-center">
      <div className="w-full max-w-md text-center">
        <p className="text-5xl font-bold mb-2">404</p>
        <h1 className="text-2xl font-semibold mb-2">Page not found</h1>
        <p className="text-gray-600 mb-8">
          The page you’re looking for doesn’t exist or may have moved.
        </p>
        <Button asChild size="lg">
          <Link href="/">Back to dashboard</Link>
        </Button>
      </div>
    </div>
  );
}
