import { useEffect, useRef, useState } from 'react'
import { supabase } from '../supabase'
import { resizeToBase64 } from '../image'

const MAX_PHOTOS = 6 // per message
// Browser speech-to-text (Chrome, Safari incl. iOS). Missing in some browsers, e.g. Firefox.
const SpeechRecognition = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition)
const SEND_PHOTOS = 8 // most recent photos sent with each request (the function keeps the same number)

// Only upload the newest photos; older ones are replaced by a "(photo)" note server-side.
function trimPhotos(history) {
  let left = SEND_PHOTOS
  const out = history.map((m) => ({ ...m }))
  for (let i = out.length - 1; i >= 0; i--) {
    const imgs = out[i].images ?? []
    const take = left > 0 ? imgs.slice(-left) : []
    left -= take.length
    out[i].sentImages = take
    out[i].photoCount = imgs.length
  }
  return out
}

const fmt = (it) =>
  `${Math.round(it.calories)} kcal · P ${Math.round(it.protein)} · C ${Math.round(it.carbs)} · F ${Math.round(it.fat)}`

// Chat with Claude to log food: describe a meal or attach photos and the
// estimate goes straight into the log. Corrections replace the last logged items.
export default function FoodChat({ onSave, onRemove, context }) {
  const [open, setOpen] = useState(false)
  // {role, text, images?: base64[], items?, loggedIds?: string[], status?: 'logged'|'replaced'|'undone'}
  const [messages, setMessages] = useState([])
  const [text, setText] = useState('')
  const [photos, setPhotos] = useState([]) // staged, not sent yet: {file, url}
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const endRef = useRef(null)
  const [listening, setListening] = useState(false)
  const recRef = useRef(null)

  // Stop the mic if the chat closes mid-dictation.
  useEffect(() => () => recRef.current?.abort(), [])

  function toggleMic() {
    if (listening) {
      recRef.current?.stop()
      return
    }
    setError('')
    const rec = new SpeechRecognition()
    rec.lang = navigator.language || 'en-US'
    rec.interimResults = true
    rec.continuous = true
    const before = text.trim() ? text.trim() + ' ' : ''
    rec.onresult = (e) => {
      let said = ''
      for (let i = 0; i < e.results.length; i++) said += e.results[i][0].transcript
      setText(before + said.trimStart())
    }
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        setError('Microphone access is blocked. Allow it for this site in your browser settings, or use the mic on your keyboard.')
      } else if (e.error !== 'no-speech' && e.error !== 'aborted') {
        setError('Voice input failed: ' + e.error)
      }
    }
    rec.onend = () => {
      setListening(false)
      recRef.current = null
    }
    recRef.current = rec
    try {
      rec.start()
      setListening(true)
    } catch {
      setError('Voice input isn’t available right now. Use the mic on your keyboard instead.')
    }
  }

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [messages, busy])

  // Free preview URLs when the chat goes away.
  const photosRef = useRef(photos)
  photosRef.current = photos
  useEffect(() => () => photosRef.current.forEach((p) => URL.revokeObjectURL(p.url)), [])

  function addPhotos(e) {
    const picked = [...e.target.files]
    e.target.value = '' // let the same photo be picked again
    setPhotos((cur) => {
      const room = MAX_PHOTOS - cur.length
      if (picked.length > room) setError(`Up to ${MAX_PHOTOS} photos per message.`)
      return [...cur, ...picked.slice(0, Math.max(0, room)).map((file) => ({ file, url: URL.createObjectURL(file) }))]
    })
  }

  function removePhoto(i) {
    setPhotos((cur) => {
      URL.revokeObjectURL(cur[i].url)
      return cur.filter((_, j) => j !== i)
    })
  }

  async function removeIds(ids) {
    for (const id of ids) await onRemove(id)
  }

  async function send(e) {
    e.preventDefault()
    if ((!text.trim() && !photos.length) || busy) return
    recRef.current?.stop()
    setBusy(true)
    setError('')
    const userText = text.trim()
    const userPhotos = photos
    try {
      const images = await Promise.all(userPhotos.map((p) => resizeToBase64(p.file, 1024)))
      const userMsg = { role: 'user', text: userText, images }
      let history = [...messages, userMsg]
      setMessages(history)
      setText('')
      setPhotos([])

      const { data, error } = await supabase.functions.invoke('food-chat', {
        body: {
          context,
          messages: trimPhotos(history).map((m) => ({
            role: m.role,
            // Tell the model what actually got logged so corrections make sense.
            text:
              m.role === 'assistant' && m.items?.length
                ? `${m.text}\n[${m.status === 'undone' ? 'Undone by user' : 'Logged'}: ${m.items
                    .map((it) => `${it.name} (${fmt(it)})`)
                    .join('; ')}]`
                : m.text,
            images: m.sentImages,
            photoCount: m.photoCount,
          })),
        },
      })
      if (error) throw new Error(await errorText(error))
      if (data?.error) throw new Error(data.error)
      if (!data?.reply && !data?.items?.length) throw new Error('Empty response, please try again.')

      const items = data.items ?? []
      let loggedIds = []
      if (items.length) {
        if (data.action === 'replace') {
          const prevIdx = history.findLastIndex((m) => m.status === 'logged')
          if (prevIdx >= 0) {
            await removeIds(history[prevIdx].loggedIds)
            history = history.map((m, i) => (i === prevIdx ? { ...m, status: 'replaced' } : m))
          }
        }
        for (const it of items) {
          const row = await onSave(it)
          if (row) loggedIds.push(row.id)
        }
      }
      setMessages([
        ...history,
        {
          role: 'assistant',
          text: data.reply,
          items,
          loggedIds,
          status: loggedIds.length ? 'logged' : undefined,
        },
      ])
      userPhotos.forEach((p) => URL.revokeObjectURL(p.url))
    } catch (err) {
      setError('Chat failed: ' + (err.message || err))
      // Put the message back so it can be retried.
      setMessages((m) => (m[m.length - 1]?.role === 'user' ? m.slice(0, -1) : m))
      setText(userText)
      setPhotos(userPhotos)
    }
    setBusy(false)
  }

  async function undo(i) {
    await removeIds(messages[i].loggedIds)
    setMessages((all) => all.map((m, j) => (j === i ? { ...m, status: 'undone' } : m)))
  }

  if (!open) return <button className="wide" onClick={() => setOpen(true)}>💬 Chat to log food</button>

  return (
    <div className="card chat">
      <div className="row">
        <h3>Chat to log food</h3>
        <div>
          {messages.length > 0 && (
            <button className="link" onClick={() => setMessages([])}>Clear</button>
          )}
          <button className="link" onClick={() => setOpen(false)}>Close</button>
        </div>
      </div>

      <div className="chat-log">
        {!messages.length && (
          <p className="muted small">
            Tell me what you ate (“2 eggs, toast with butter, black coffee”) or attach photos and I’ll log it.
            Correct me if I’m off (“that was a small bowl”) and I’ll update the entry.
          </p>
        )}
        {messages.map((m, i) => (
          <div key={i} className={'bubble ' + m.role}>
            {m.images?.length > 0 && (
              <div className={'bubble-photos' + (m.images.length > 1 ? ' multi' : '')}>
                {m.images.map((img, j) => (
                  <img key={j} src={`data:image/jpeg;base64,${img}`} alt={`Attached food ${j + 1}`} />
                ))}
              </div>
            )}
            {m.text && <p>{m.text}</p>}
            {m.items?.map((it, j) => (
              <div className={'item' + (m.status === 'logged' ? '' : ' struck')} key={j}>
                <div>
                  <b>{it.name}</b>
                  <div className="muted small">{fmt(it)}</div>
                </div>
              </div>
            ))}
            {m.status === 'logged' && (
              <div className="row small">
                <span className="good">✓ Logged</span>
                <button className="link" onClick={() => undo(i)}>Undo</button>
              </div>
            )}
            {m.status === 'replaced' && <span className="muted small">Replaced by the correction below</span>}
            {m.status === 'undone' && <span className="muted small">Removed from log</span>}
          </div>
        ))}
        {busy && (
          <div className="bubble assistant" aria-label="Thinking">
            <span className="typing"><i /><i /><i /></span>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {error && <div className="error">{error}</div>}

      {photos.length > 0 && (
        <div className="chat-staged">
          {photos.map((p, i) => (
            <div className="chat-thumb" key={p.url}>
              <img src={p.url} alt={`Photo ${i + 1} to send`} />
              <button type="button" onClick={() => removePhoto(i)} disabled={busy} aria-label={`Remove photo ${i + 1}`}>
                ✕
              </button>
            </div>
          ))}
        </div>
      )}

      <form className="chat-input" onSubmit={send}>
        <label className={'file-btn attach' + (photos.length >= MAX_PHOTOS ? ' disabled' : '')} title="Attach photos">
          📷
          <input
            type="file"
            accept="image/*"
            multiple
            hidden
            disabled={busy || photos.length >= MAX_PHOTOS}
            onChange={addPhotos}
          />
        </label>
        {SpeechRecognition && (
          <button
            type="button"
            className={'mic' + (listening ? ' on' : '')}
            onClick={toggleMic}
            disabled={busy}
            aria-label={listening ? 'Stop dictation' : 'Dictate'}
            aria-pressed={listening}
            title={listening ? 'Stop' : 'Speak'}
          >
            🎤
          </button>
        )}
        <input
          placeholder={listening ? 'Listening…' : photos.length ? 'Add a note (optional)' : 'What did you eat?'}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button className="primary" disabled={busy || (!text.trim() && !photos.length)}>Send</button>
      </form>
    </div>
  )
}

// supabase-js hides the function's JSON error behind a generic message.
async function errorText(error) {
  try {
    const body = await error.context?.json()
    if (body?.error) return body.error
  } catch {
    // not JSON
  }
  return error.message
}
