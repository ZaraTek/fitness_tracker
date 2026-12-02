import { useMemo, useState } from 'react'

const fmt = (f, k = 1) =>
  `${Math.round(f.calories * k)} kcal · P ${Math.round(f.protein * k)} · C ${Math.round(f.carbs * k)} · F ${Math.round(f.fat * k)}`

// "My foods": saved dishes you can log again with one tap.
export default function SavedFoods({ foods, onAdd, onDelete }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [servings, setServings] = useState(1)
  const [editing, setEditing] = useState(false)
  const [added, setAdded] = useState(null) // id of the food just added, for a brief ✓

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? foods.filter((f) => f.name.toLowerCase().includes(q)) : foods
  }, [foods, query])

  async function add(f) {
    if (await onAdd(f, servings)) {
      setAdded(f.id)
      setTimeout(() => setAdded((a) => (a === f.id ? null : a)), 1200)
    }
  }

  if (!open) {
    return (
      <button className="wide" onClick={() => setOpen(true)}>
        ⭐ My foods{foods.length ? ` (${foods.length})` : ''}
      </button>
    )
  }

  return (
    <div className="card saved">
      <div className="row">
        <h3>My foods</h3>
        <div>
          {foods.length > 0 && (
            <button className="link" onClick={() => setEditing(!editing)}>{editing ? 'Done' : 'Edit'}</button>
          )}
          <button
            className="link"
            onClick={() => {
              setOpen(false)
              setEditing(false)
            }}
          >
            Close
          </button>
        </div>
      </div>

      {foods.length === 0 ? (
        <p className="muted small">
          Nothing saved yet. Tap ☆ on any logged food, or tick “Save to My foods” when adding one, and it shows up
          here for one-tap logging.
        </p>
      ) : (
        <>
          <div className="saved-controls">
            <input placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
            <div className="servings" aria-label="Servings">
              <button type="button" onClick={() => setServings((s) => Math.max(0.5, s - 0.5))} aria-label="Fewer servings">−</button>
              <span>{servings}×</span>
              <button type="button" onClick={() => setServings((s) => Math.min(10, s + 0.5))} aria-label="More servings">+</button>
            </div>
          </div>
          <div className="saved-list">
            {shown.map((f) => (
              <div className="saved-row" key={f.id}>
                <div className="saved-info">
                  <b>{f.name}</b>
                  <div className="muted small">{fmt(f, servings)}</div>
                </div>
                {editing ? (
                  <button className="link danger" onClick={() => onDelete(f.id)} aria-label={`Remove ${f.name}`}>
                    ✕
                  </button>
                ) : (
                  <button className={added === f.id ? 'added' : 'primary'} onClick={() => add(f)} disabled={added === f.id}>
                    {added === f.id ? '✓' : '+ Add'}
                  </button>
                )}
              </div>
            ))}
            {shown.length === 0 && <p className="muted small">No matches.</p>}
          </div>
        </>
      )}
    </div>
  )
}
