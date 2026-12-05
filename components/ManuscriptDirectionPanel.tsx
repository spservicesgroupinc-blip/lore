import { useEffect, useId, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { BookProject, ManuscriptDirection, ManuscriptQuestion } from '../types';
import { generateManuscriptQuestions } from '../services/ai';

interface ManuscriptDirectionPanelProps {
  project: BookProject;
  disabled: boolean;
  onSave: (direction: ManuscriptDirection) => void;
}

function QuestionField({ question, answer, disabled, onAnswer }: {
  question: ManuscriptQuestion;
  answer: string;
  disabled: boolean;
  onAnswer: (answer: string) => void;
}) {
  const id = useId();
  const [choosingOwnAnswer, setChoosingOwnAnswer] = useState(false);
  const optionIndex = question.options.indexOf(answer);
  const isCustom = choosingOwnAnswer || (Boolean(answer) && optionIndex < 0);
  const selection = isCustom ? 'custom' : optionIndex < 0 ? '' : String(optionIndex);

  return (
    <div className="manuscript-direction-field">
      <label htmlFor={id}>{question.question}</label>
      <select id={id} value={selection} className="editor-input" disabled={disabled} onChange={event => {
        const value = event.target.value;
        setChoosingOwnAnswer(value === 'custom');
        onAnswer(value === '' || value === 'custom' ? '' : question.options[Number(value)]);
      }}>
        <option value="">Leave open</option>
        {question.options.map((option, index) => (
          <option key={option} value={index}>{option}{index === question.recommendedOption ? ' (Suggested)' : ''}</option>
        ))}
        <option value="custom">Write my own answer</option>
      </select>
      {isCustom && <>
        <label htmlFor={`${id}-answer`}>Your answer</label>
        <textarea id={`${id}-answer`} className="editor-input" rows={2} maxLength={500} disabled={disabled}
          value={answer} onChange={event => onAnswer(event.target.value)} />
      </>}
    </div>
  );
}

export function ManuscriptDirectionPanel({ project, disabled, onSave }: ManuscriptDirectionPanelProps) {
  const headingId = useId();
  const requestRef = useRef<AbortController | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const direction = project.manuscriptDirection;
  const hasAnswers = direction && Object.values(direction.answers).some(answer => answer.trim());
  const outlineChapters = project.outline?.chapters;
  const outlineTitle = project.outline?.title;
  const outlineDescription = project.outline?.description;
  useEffect(() => () => requestRef.current?.abort(), [outlineChapters, outlineTitle, outlineDescription, project.sources, project.customInstruction, project.writingStyle]);

  async function loadQuestions() {
    if (disabled || requestRef.current) return;
    const request = new AbortController();
    requestRef.current = request;
    setLoading(true);
    setError('');
    try {
      const questions = await generateManuscriptQuestions(project, request.signal);
      if (!request.signal.aborted) onSave({ questions, answers: {} });
    } catch (error) {
      if (!request.signal.aborted) setError(error instanceof Error ? error.message : 'Could not get writing questions. Try again.');
    } finally {
      requestRef.current = null;
      setLoading(false);
    }
  }

  return (
    <section className="editor-compose-card manuscript-direction" aria-labelledby={headingId}>
      <h2 id={headingId}>Review writing direction</h2>
      {!direction && (
        <p className="editor-field-help">Optional. Get up to three questions based on your notes and outline.</p>
      )}
      {direction && (direction.questions.length ? <>
        <p className="editor-field-help" role="status">Answer any questions you want Lore to use when drafting. Your answers save as you go.</p>
        {direction.questions.map(question => (
          <QuestionField key={`${question.id}-${question.question}`} question={question} answer={direction.answers[question.id] ?? ''} disabled={disabled || loading}
            onAnswer={answer => onSave({ ...direction, answers: { ...direction.answers, [question.id]: answer } })} />
        ))}
      </> : <p className="editor-field-help" role="status">Your notes and outline give Lore enough direction to start drafting.</p>)}
      {!hasAnswers && (
        <button type="button" className="editor-tool-button" onClick={loadQuestions} disabled={loading || disabled}>
          {loading && <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />}
          {loading ? 'Reading your notes…' : direction ? 'Refresh questions' : 'Get writing questions'}
        </button>
      )}
      {error && <p className="editor-field-help" role="alert">{error}</p>}
    </section>
  );
}
