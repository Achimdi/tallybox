import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { PageHeader } from '@/components/PageHeader'

const TOPICS: readonly { question: string; answer: ReactNode }[] = [
  {
    question: 'How does stock go up and down?',
    answer:
      'Stock goes down when an order is confirmed and goes back up if you void it. A delivery (Restock) adds to it. If your count on the shelf is different, use Adjust stock on the item and give a reason. Every change is kept in the stock ledger and can never be edited.',
  },
  {
    question: 'When is an order confirmed?',
    answer:
      'Only after the person selling ticks "Payment received". Tallybox does not take payments: you check the cash, the transfer or the card machine yourself. Until then the order can be held, and a held order takes no stock.',
  },
  {
    question: 'What does voiding an order do?',
    answer:
      'It cancels a confirmed order, for example a mistake or a refund. Its items go back into stock and the order stays on record, marked voided, with your reason. Only you, the owner, can void.',
  },
  {
    question: 'What can staff see?',
    answer:
      'Staff take orders, hold and resume them, see their own orders for today and check what is in stock. They never see sales totals, cost prices, reports or settings.',
  },
  {
    question: 'A staff member forgot their password',
    answer:
      'Open More, then Staff, choose the person and set a new temporary password. Tell them in person; they can change it after signing in.',
  },
  {
    question: 'Someone has left',
    answer:
      'Turn their account off from More, then Staff. They are signed out and cannot sign in again. Their past orders are kept.',
  },
  {
    question: 'What if the internet goes off?',
    answer:
      'Keep selling. A phone that is signed in sells from its own copy of your items: confirm as usual and share or print the receipt, which shows a code like OFF-K7QM-0003. The sale stays on that phone and is sent when the internet is back, where it gets its order number. If other phones sold the same stock meanwhile, the count stops at 0 and the owner sees the order flagged. Voids, restocks, stock counts, reports and settings wait for the internet. To sell offline, a phone must have opened New order once while online.',
  },
  {
    question: 'My access is ending',
    answer:
      'Contact the person who set up Tallybox for you. When access ends there are a few days of grace, then nobody in the business can sign in until it is extended. Your data is kept.',
  },
]

/** Short answers to the questions owners ask most. */
export default function HelpPage() {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5 desk:gap-4">
      <PageHeader back={{ to: '/owner/more', label: 'More' }} title="Help" />
      <div className="flex flex-col gap-3 desk:gap-2">
        {TOPICS.map((topic) => (
          <details
            key={topic.question}
            className="group rounded-card border border-line bg-surface-raised"
          >
            <summary className="flex min-h-(--tb-row) cursor-pointer items-center px-4 py-3 text-body font-medium text-ink desk:py-2.5">
              {topic.question}
            </summary>
            <p className="px-4 pb-4 text-body text-ink-muted">{topic.answer}</p>
          </details>
        ))}
      </div>
      <p className="text-body text-ink-muted">
        Still stuck? See{' '}
        <Link to="/support" className="font-semibold text-primary underline">
          Support
        </Link>{' '}
        to reach us, and{' '}
        <Link to="/privacy" className="font-semibold text-primary underline">
          Privacy
        </Link>{' '}
        for how your information is looked after.
      </p>
    </div>
  )
}
