import { Text, TextInput } from '@mantine/core'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CARD_DESCRIPTION_MAX, type CardDto } from '@uhppote-desk/shared'
import { api, notifyError, notifyOk } from '../lib/api'

/**
 * Description of a card (colour, vehicle, printed serial), edited in place: saved when the field loses the focus or on
 * Enter, if changed. Read-only: the text.
 */
export function CardDescriptionInput({
  card,
  readOnly,
  onSaved,
}: {
  card: Pick<CardDto, 'id' | 'number' | 'personId' | 'status' | 'description'>
  readOnly: boolean
  onSaved: () => void
}) {
  const { t } = useTranslation()
  const [value, setValue] = useState(card.description)
  useEffect(() => setValue(card.description), [card.description])

  if (readOnly) return card.description ? <>{card.description}</> : <Text c="dimmed">—</Text>

  const save = () => {
    const description = value.trim()
    if (description === card.description) return
    api
      .put(`/cards/${card.id}`, { number: card.number, personId: card.personId, status: card.status, description })
      .then(() => {
        notifyOk(t('cards.descriptionSaved'))
        onSaved()
      })
      .catch((err) => {
        setValue(card.description)
        notifyError(err)
      })
  }

  return (
    <TextInput
      size="xs"
      aria-label={t('cards.colDescription')}
      maxLength={CARD_DESCRIPTION_MAX}
      value={value}
      onChange={(e) => setValue(e.currentTarget.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
      }}
    />
  )
}
