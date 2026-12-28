import { Link } from 'wouter';
import { Mark } from '@/components/mail/bits';

export default function NotFound() {
  return (
    <main className="relative flex h-dvh flex-col justify-end overflow-hidden bg-background p-6 text-foreground md:p-10">
      <Mark className="absolute -right-[12vw] -top-[8vw] w-[86vw] rotate-[24deg]" />
      <h1 className="display cut relative text-[15vw] uppercase leading-[0.84] md:text-[10vw]">
        Flew past it.
      </h1>
      <p className="prose-mail relative mt-6">There is no page here.</p>
      <Link
        href="/inbox"
        data-testid="link-inbox"
        className="btn relative mt-6 self-start"
      >
        Go to your inbox
      </Link>
    </main>
  );
}
