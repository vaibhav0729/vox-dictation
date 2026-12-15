import { BookText, Plus, Trash2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'

const MAX_TERMS = 100
const MAX_TERM_LENGTH = 80

type PersonalVocabularyPageProps = {
  terms: string[]
  onChange: (terms: string[]) => void
}

export default function PersonalVocabularyPage({ terms, onChange }: PersonalVocabularyPageProps) {
  const [newTerm, setNewTerm] = useState('')
  const [error, setError] = useState('')

  const addTerm = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const term = newTerm.trim().replace(/\s+/g, ' ')
    if (!term) return
    if (term.length > MAX_TERM_LENGTH) {
      setError(`Keep each term under ${MAX_TERM_LENGTH} characters.`)
      return
    }
    if (terms.some((existing) => existing.toLocaleLowerCase() === term.toLocaleLowerCase())) {
      setError('That term is already in your vocabulary.')
      return
    }
    if (terms.length >= MAX_TERMS) {
      setError(`You can add up to ${MAX_TERMS} terms.`)
      return
    }

    onChange([...terms, term])
    setNewTerm('')
    setError('')
  }

  return (
    <div className="vocabulary-page">
      <div className="page-heading vocabulary-heading">
        <div>
          <h1>Personal vocabulary</h1>
          <p>Help Vox keep names and specialist terms spelled the way you use them.</p>
        </div>
        <span className="vocabulary-count">{terms.length} / {MAX_TERMS} terms</span>
      </div>

      <section className="vocabulary-panel" aria-labelledby="vocabulary-add-heading">
        <div className="vocabulary-panel-heading">
          <div className="vocabulary-panel-icon"><BookText size={18} strokeWidth={1.8} /></div>
          <div>
            <h2 id="vocabulary-add-heading">Your terms</h2>
            <p>Add names, acronyms, product names, packages, and technical vocabulary.</p>
          </div>
        </div>

        <form className="vocabulary-form" onSubmit={addTerm}>
          <label className="sr-only" htmlFor="personal-vocabulary-term">Term to add</label>
          <input
            id="personal-vocabulary-term"
            value={newTerm}
            onChange={(event) => {
              setNewTerm(event.target.value)
              if (error) setError('')
            }}
            placeholder="For example, Kubernetes"
            maxLength={MAX_TERM_LENGTH + 1}
            autoComplete="off"
          />
          <button className="primary-button vocabulary-add-button" type="submit" disabled={!newTerm.trim() || terms.length >= MAX_TERMS}>
            <Plus size={15} /> Add term
          </button>
        </form>
        {error && <p className="vocabulary-error" role="alert">{error}</p>}

        {terms.length ? (
          <ul className="vocabulary-list" aria-label="Saved vocabulary terms">
            {terms.map((term, index) => (
              <li className="vocabulary-term" key={`${term.toLocaleLowerCase()}-${index}`}>
                <span>{term}</span>
                <button
                  type="button"
                  className="vocabulary-remove"
                  aria-label={`Remove ${term}`}
                  title={`Remove ${term}`}
                  onClick={() => onChange(terms.filter((_, termIndex) => termIndex !== index))}
                >
                  <Trash2 size={14} />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="vocabulary-empty">
            <BookText size={19} strokeWidth={1.7} />
            <span>No terms yet. Add a few words Vox should recognize and preserve.</span>
          </div>
        )}
      </section>

      <aside className="vocabulary-privacy" aria-label="Vocabulary privacy">
        <strong>Stored on this device</strong>
        <p>Your list stays in Vox on this device. With regular Transcript cleanup, these terms are sent to OpenAI with the transcript as spelling hints. Faithful mode keeps recognized words unchanged, so vocabulary terms cannot override them.</p>
      </aside>
    </div>
  )
}
