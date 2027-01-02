import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Privacy Policy — Spendwise",
  description: "How Spendwise collects, uses, and protects your data.",
};

const LAST_UPDATED = "December 22, 2026";
const CONTACT_EMAIL = "support@spendwise.app"; // TODO: replace with your real contact email

export default function PrivacyPage() {
  return (
    <main className="font-sans min-h-screen px-6 py-12 sm:px-8">
      <article className="mx-auto max-w-2xl text-[15px] leading-relaxed text-gray-700">
        <Link href="/" className="text-sm text-gray-500 underline hover:text-gray-700">
          ← Back
        </Link>

        <h1 className="mt-6 mb-2 text-3xl font-bold text-gray-900">Privacy Policy</h1>
        <p className="mb-8 text-sm text-gray-500">Last updated: {LAST_UPDATED}</p>

        <p className="mb-6">
          Spendwise (&quot;we&quot;, &quot;us&quot;) helps you parse and visualize your bank and credit-card
          statements. This policy explains what data we collect, how we use it, and the choices you have.
          By using Spendwise you agree to the practices described here.
        </p>

        <Section title="Information we collect">
          <ul className="list-disc space-y-2 pl-5">
            <li>
              <strong>Account information.</strong> When you sign in with Google, we receive your name,
              email address, and profile image from your Google account.
            </li>
            <li>
              <strong>Statement data.</strong> When you upload a PDF statement, we extract the text to
              identify transactions (dates, descriptions, and amounts) and store the resulting
              transaction records associated with your account. From a credit card statement we also store
              the date and amount of each payment made to the card.
            </li>
            <li>
              <strong>Onboarding details.</strong> Information you provide during onboarding, such as
              display name, company, and phone number.
            </li>
            <li>
              <strong>Usage data.</strong> Basic technical and usage information needed to operate the
              service, including AI-assistant usage counts used to enforce rate limits.
            </li>
          </ul>
        </Section>

        <Section title="How we use your information">
          <ul className="list-disc space-y-2 pl-5">
            <li>To provide the core service: parsing statements and displaying your transactions.</li>
            <li>To power the AI assistant, which answers questions about your transaction data.</li>
            <li>To authenticate you and keep your account secure.</li>
            <li>To enforce fair-use limits and operate, maintain, and improve the service.</li>
          </ul>
        </Section>

        <Section title="AI processing">
          <p>
            The in-app AI assistant sends a summary of your transaction data to our AI provider
            (Anthropic) to generate responses. This data is processed to answer your request and is
            not used by us to train models. Please review Anthropic&apos;s policies for details on
            their handling of API data.
          </p>
          <p className="mt-3">
            Demo accounts (the &quot;Try the live demo&quot; sandboxes, which need no sign-in) may instead
            use Google&apos;s Gemini API on its free tier. Under Google&apos;s terms for that tier,
            Google may use the messages and images you send to improve its products and models. The
            chat panel says when this applies. Use only sample data in the demo, and do not attach
            photos of real receipts or statements.
          </p>
        </Section>

        <Section title="How your data is stored and shared">
          <p className="mb-3">
            Your data is stored in a managed MongoDB database. We do not sell your personal
            information. We share data only with service providers that help us run Spendwise —
            for example our database host (MongoDB Atlas), authentication (Google), email (Resend),
            and AI processing (Anthropic, and Google for demo accounts) — and only as needed to provide the service, or where
            required by law.
          </p>
        </Section>

        <Section title="Data retention and deletion">
          <p>
            We retain your data for as long as your account is active. You may request deletion of
            your account and associated data at any time by contacting us at the address below.
          </p>
        </Section>

        <Section title="Your rights">
          <p>
            Depending on your location, you may have rights to access, correct, export, or delete
            your personal data. To exercise these rights, contact us at{" "}
            <a className="underline" href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
          </p>
        </Section>

        <Section title="Changes to this policy">
          <p>
            We may update this policy from time to time. Material changes will be reflected by
            updating the &quot;Last updated&quot; date above.
          </p>
        </Section>

        <Section title="Contact">
          <p>
            Questions about this policy? Email{" "}
            <a className="underline" href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
          </p>
        </Section>

        <p className="mt-10 text-sm text-gray-500">
          See also our{" "}
          <Link href="/terms" className="underline hover:text-gray-700">
            Terms of Service
          </Link>
          .
        </p>
      </article>
    </main>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-8">
      <h2 className="mb-3 text-xl font-semibold text-gray-900">{title}</h2>
      {children}
    </section>
  );
}
