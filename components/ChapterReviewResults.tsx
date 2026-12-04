import type { ChapterReview } from '../services/manuscript';

export type ChapterReviewStatus =
  | { status: 'loading' }
  | { status: 'complete'; review: ChapterReview }
  | { status: 'error'; message: string };

const CATEGORY_LABELS: Record<ChapterReview['findings'][number]['category'], string> = {
  continuity: 'Continuity',
  voice: 'Voice',
  outline: 'Outline',
  repetition: 'Repetition',
  'author-instructions': 'Writer’s instructions',
  'factual-grounding': 'Source check',
  copyedit: 'Copyedit',
};

export function ChapterReviewResults({ result }: { result: ChapterReviewStatus | null }) {
  const review = result?.status === 'complete' ? result.review : null;
  const count = review?.findings.length ?? 0;
  const status = result?.status === 'loading'
    ? 'Reviewing chapter…'
    : review && (count ? `${count} ${count === 1 ? 'finding' : 'findings'}` : 'No issues found in this review.');

  return (
    <>
      <p className="editor-review-status" role="status">{status}</p>
      {result?.status === 'error' && <p className="editor-review-error" role="alert">{result.message}</p>}
      {review && (review.contextExcerpted || count > 0) && (
        <section className="editor-review-results" aria-label="Chapter review results">
          {review.contextExcerpted && <p>The review used excerpts from the book material.</p>}
          {count > 0 && (
            <ul>
              {review.findings.map(({ category, passage, issue, suggestion, evidence }, index) => (
                <li key={index}>
                  <p><strong>{CATEGORY_LABELS[category]}</strong></p>
                  {passage && <blockquote>{passage}</blockquote>}
                  <p>{issue}</p>
                  <p>{suggestion}</p>
                  {evidence && <p><span>{evidence.reference}</span> <q>{evidence.quote}</q></p>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </>
  );
}
