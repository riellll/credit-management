import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Terms of Service — Spendwise",
  description: "The terms governing your use of Spendwise.",
};

const LAST_UPDATED = "June 28, 2026";
const CONTACT_EMAIL = "support@spendwise.app"; // TODO: replace with your real contact email

export default function TermsPage() {
  return (
    <main className="font-sans min-h-screen px-6 py-12 sm:px-8">
      <article className="mx-auto max-w-2xl text-[15px] leading-relaxed text-gray-700">
        <Link href="/" className="text-sm text-gray-500 underline hover:text-gray-700">
          ← Back
        </Link>

        <h1 className="mt-6 mb-2 text-3xl font-bold text-gray-900">Terms of Service</h1>
        <p className="mb-8 text-sm text-gray-500">Last updated: {LAST_UPDATED}</p>

        <p className="mb-6">
          These Terms of Service (&quot;Terms&quot;) govern your access to and use of Spendwise
          (the &quot;Service&quot;). By creating an account or using the Service, you agree to these Terms.
          If you do not agree, do not use the Service.
        </p>

        <Section title="Eligibility and accounts">
          <p>
            You must be at least 18 years old to use the Service. You are responsible for the activity
            that happens under your account and for keeping your login secure. You sign in through
            Google, and you agree to provide accurate information during onboarding.
          </p>
        </Section>

        <Section title="Acceptable use">
          <ul className="list-disc space-y-2 pl-5">
            <li>Only upload statements and data that you own or are authorized to use.</li>
            <li>Do not misuse the Service, attempt to disrupt it, or access it in unauthorized ways.</li>
            <li>Do not use the Service for any unlawful purpose.</li>
          </ul>
        </Section>

        <Section title="Your data">
          <p>
            You retain ownership of the statements and data you upload. You grant us the limited rights
            needed to process and display that data to provide the Service, as described in our{" "}
            <Link href="/privacy" className="underline hover:text-gray-700">
              Privacy Policy
            </Link>
            .
          </p>
        </Section>

        <Section title="AI assistant and no financial advice">
          <p>
            The Service includes an AI assistant and automated parsing that may contain errors. Output
            is provided for informational purposes only and does not constitute financial, tax, legal,
            or investment advice. Always verify important figures against your official statements before
            relying on them.
          </p>
        </Section>

        <Section title="Subscriptions and payments">
          <p>
            Some features may require a paid subscription. Pricing and billing terms will be presented
            at the point of purchase. Subscriptions renew automatically until cancelled, and you may
            cancel at any time through your account; access continues until the end of the current
            billing period. Payments are processed by our payment provider.
          </p>
        </Section>

        <Section title="Service availability and changes">
          <p>
            We may modify, suspend, or discontinue any part of the Service at any time. We aim to keep
            the Service available but do not guarantee uninterrupted access.
          </p>
        </Section>

        <Section title="Disclaimers and limitation of liability">
          <p className="mb-3">
            The Service is provided &quot;as is&quot; and &quot;as available&quot; without warranties of any kind, to
            the fullest extent permitted by law. We are not liable for any indirect, incidental, or
            consequential damages arising from your use of the Service.
          </p>
        </Section>

        <Section title="Termination">
          <p>
            You may stop using the Service and request account deletion at any time. We may suspend or
            terminate access if you violate these Terms.
          </p>
        </Section>

        <Section title="Changes to these Terms">
          <p>
            We may update these Terms from time to time. Material changes will be reflected by updating
            the &quot;Last updated&quot; date above. Continued use after changes means you accept the updated Terms.
          </p>
        </Section>

        <Section title="Contact">
          <p>
            Questions about these Terms? Email{" "}
            <a className="underline" href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
          </p>
        </Section>

        <p className="mt-10 text-sm text-gray-500">
          See also our{" "}
          <Link href="/privacy" className="underline hover:text-gray-700">
            Privacy Policy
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
