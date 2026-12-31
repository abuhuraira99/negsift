/**
 * Every way to reach the maker, in one list. The app, the public pages and the README follow it.
 * To add a platform, fill in its address. A way without one is left out, and the buttons close the gap.
 */
export interface Way {
  readonly id: string;
  readonly name: string;
  readonly href: string;
  /** 'order' is a marketplace, where the work can be ordered and paid through the platform. */
  readonly kind: 'talk' | 'order';
}

const HELLO = 'Hi Abu, I saw Negsift. My team spends its time on: ';

const ALL: readonly Way[] = [
  {
    id: 'whatsapp',
    name: 'WhatsApp',
    href: `https://wa.me/923296247414?text=${encodeURIComponent(HELLO)}`,
    kind: 'talk',
  },
  {
    id: 'email',
    name: 'Email',
    href: 'mailto:iamabuhuraira7@gmail.com?subject=Negsift',
    kind: 'talk',
  },
  {
    id: 'linkedin',
    name: 'LinkedIn',
    href: 'https://www.linkedin.com/in/abu-huraira-dev/',
    kind: 'talk',
  },
  { id: 'upwork', name: 'Upwork', href: '', kind: 'order' },
  { id: 'fiverr', name: 'Fiverr', href: '', kind: 'order' },
  { id: 'freelancer', name: 'Freelancer', href: '', kind: 'order' },
  { id: 'contra', name: 'Contra', href: '', kind: 'order' },
];

export const WAYS: readonly Way[] = ALL.filter((w) => w.href !== '');
