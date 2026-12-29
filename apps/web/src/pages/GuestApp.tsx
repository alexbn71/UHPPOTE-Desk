import { Alert, Box, Button, Card, Container, Group, Loader, Stack, Text, TextInput, Title } from '@mantine/core'
import {
  IconAlertTriangle,
  IconDeviceMobileOff,
  IconLinkOff,
  IconMapPin,
  IconNfc,
  IconWifiOff,
} from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { GuestViewDoor, GuestViewDto } from '@uhppote-desk/shared'
import { Credits } from '../components/Credits'
import { HoldButton } from '../components/HoldButton'
import { LanguageSelect } from '../components/LanguageSelect'
import i18n from '../i18n'
import { api, ApiError, errorMessage, notifyError, notifyOk } from '../lib/api'
import { useCodes } from '../lib/codes'
import { fmtDateTimeShort } from '../lib/format'

/** The links of the passes used on this phone: the tag at a door finds the pass that opens it. */
const STORED_LINKS = 'uhd-guest-links'
const MAX_STORED_LINKS = 10

function storedLinks(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(STORED_LINKS) ?? '[]') as unknown
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function rememberLink(token: string, keep: boolean): void {
  const others = storedLinks().filter((x) => x !== token)
  try {
    localStorage.setItem(STORED_LINKS, JSON.stringify(keep ? [token, ...others].slice(0, MAX_STORED_LINKS) : others))
  } catch {
    // private browsing: the tag will not find the pass
  }
}

/** The phone's position, for the doors that open only near them. */
function currentPosition(): Promise<{ lat: number; lon: number; accuracy: number }> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) return reject(new Error(i18n.t('guestApp.noLocation')))
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy }),
      () => reject(new Error(i18n.t('guestApp.noLocation'))),
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 10_000 },
    )
  })
}

/** The page of the tag at a door (/g/tag/<tag>): the pass of this phone that opens that door. */
export function GuestTagApp({ tag }: { tag: string }) {
  const { t } = useTranslation()
  const found = useQuery({
    queryKey: ['guest-tag', tag],
    queryFn: async () => {
      for (const token of storedLinks()) {
        try {
          const v = await api.get<GuestViewDto>(`/guest/${token}?tag=${tag}`)
          if (v.doors.some((d) => d.viaTag)) return token
        } catch (err) {
          if (err instanceof ApiError && err.status === 404) rememberLink(token, false)
        }
      }
      return null
    },
    retry: false,
  })
  if (found.data) return <GuestApp token={found.data} tag={tag} />
  return (
    <GuestFrame>
      {found.isLoading ? (
        <Group justify="center" mt="xl">
          <Loader />
        </Group>
      ) : (
        <Alert color="orange" icon={<IconNfc />} title={t('guestApp.tagNoPassTitle')} mt="md">
          {t('guestApp.tagNoPassText')}
        </Alert>
      )}
    </GuestFrame>
  )
}

/** The page a guest link opens (/g/<token>): no login, only the doors of the pass. */
export function GuestApp({ token, tag }: { token: string; tag?: string }) {
  const { t } = useTranslation()
  const [pin, setPin] = useState('')
  // the phone's position, asked once when some door opens only near it: the doors out of range are hidden
  const [here, setHere] = useState<{ lat: number; lon: number; accuracy: number } | null>(null)
  const [showAll, setShowAll] = useState(false)
  const view = useQuery({
    queryKey: ['guest', token, tag, here],
    queryFn: () => {
      const q = new URLSearchParams()
      if (tag) q.set('tag', tag)
      if (here) {
        q.set('lat', String(here.lat))
        q.set('lon', String(here.lon))
        q.set('accuracy', String(Math.round(here.accuracy)))
      }
      const qs = q.toString()
      return api.get<GuestViewDto>(`/guest/${token}${qs ? `?${qs}` : ''}`)
    },
    retry: false,
    refetchInterval: 60_000,
    placeholderData: (previous) => previous,
  })
  const g = view.data
  const wantsPosition = !tag && !!g?.doors.some((d) => d.needsLocation)
  useEffect(() => {
    if (!wantsPosition || here) return
    currentPosition().then(setHere, () => {}) // no position: all the doors, as before
  }, [wantsPosition, here])
  // from the tag at a door: only that door
  const listed = g ? (tag ? g.doors.filter((d) => d.viaTag) : g.doors) : []
  const near = listed.filter((d) => !d.far)
  const hidden = showAll ? 0 : listed.length - near.length
  const doors = showAll ? listed : near
  const notFound = view.error instanceof ApiError && view.error.status === 404
  useEffect(() => {
    if (g) rememberLink(token, true)
    else if (notFound) rememberLink(token, false)
  }, [g, notFound, token])

  const open = async (door: GuestViewDoor) => {
    try {
      const location = door.needsLocation ? await currentPosition() : undefined
      await api.post(`/guest/${token}/doors/${door.id}/open`, {
        ...(g?.pinRequired && { pin }),
        ...(tag && { tag }),
        ...(location && { location }),
      })
      notifyOk(t('mobile.opened', { door: door.name }))
    } catch (err) {
      notifyError(err)
    } finally {
      void view.refetch()
    }
  }

  return (
    <GuestFrame>
      {view.isLoading ? (
        <Group justify="center" mt="xl">
          <Loader />
        </Group>
      ) : view.error ? (
        <LinkError error={view.error} />
      ) : g ? (
        <Stack>
          <Title order={2}>{t('guestApp.hello', { name: g.name })}</Title>
          <Validity g={g} />
          {g.otherDevice ? (
            <Alert color="red" icon={<IconDeviceMobileOff />} title={t('guestApp.otherDeviceTitle')}>
              {t('guestApp.otherDeviceText')}
            </Alert>
          ) : g.status !== 'active' ? (
            <Alert color="orange" icon={<IconAlertTriangle />} title={t('guestApp.inactiveTitle')}>
              {t(`errors.guestStatus.${g.status}` as 'errors.guestStatus.expired')}
            </Alert>
          ) : listed.length === 0 ? (
            <Text c="dimmed">{t('guestApp.noDoors')}</Text>
          ) : (
            <>
              {g.pinRequired && (
                // a text field masked with dots, not a password field: the browser must not offer
                // the saved passwords (nor offer to save the PIN) as if this were a login
                <TextInput
                  label={t('guestApp.pin')}
                  description={t('guestApp.pinHint')}
                  inputMode="numeric"
                  autoComplete="off"
                  data-1p-ignore
                  data-lpignore="true"
                  name="guest-pin"
                  maxLength={8}
                  size="lg"
                  value={pin}
                  onChange={(e) => setPin(e.currentTarget.value.replace(/\D/g, ''))}
                  styles={{ input: { WebkitTextSecurity: 'disc', letterSpacing: '0.3em' } as React.CSSProperties }}
                />
              )}
              <Text>{t('guestApp.intro')}</Text>
              {doors.map((d) => (
                <Card key={d.id} withBorder padding="md">
                  <Text fw={600} mb="sm">
                    {d.name}
                  </Text>
                  {d.notLocal ? (
                    <Alert color="orange" icon={<IconWifiOff />} p="xs">
                      {t('guestApp.notLocal')}
                    </Alert>
                  ) : (
                    <>
                      {d.needsLocation && (
                        <Group gap={4} mb="xs" wrap="nowrap">
                          <IconMapPin size={14} color="var(--mantine-color-dimmed)" />
                          <Text size="xs" c="dimmed">
                            {t('guestApp.needsLocation')}
                          </Text>
                        </Group>
                      )}
                      <HoldButton name={d.name} onConfirm={() => open(d)} />
                    </>
                  )}
                </Card>
              ))}
              {doors.length === 0 && <Text c="dimmed">{t('guestApp.noneNear')}</Text>}
              {hidden > 0 && (
                <Button variant="subtle" leftSection={<IconMapPin size={16} />} onClick={() => setShowAll(true)}>
                  {t('guestApp.showFar', { count: hidden })}
                </Button>
              )}
              <Text size="sm" c="dimmed">
                {t('guestApp.tip')}
              </Text>
            </>
          )}
        </Stack>
      ) : null}
    </GuestFrame>
  )
}

/** Header and footer of the guest pages. */
function GuestFrame({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  return (
    <Box mih="100dvh" bg="var(--mantine-color-body)">
      <Group
        justify="space-between"
        px="md"
        py="sm"
        style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}
      >
        <Group gap="xs">
          <img src="/icon.svg" width={28} height={28} alt="" />
          <Title order={4}>{t('app.name')}</Title>
        </Group>
        <LanguageSelect />
      </Group>
      <Container size="xs" p="md">
        {children}
        <Credits />
      </Container>
    </Box>
  )
}

function Validity({ g }: { g: GuestViewDto }) {
  const { t } = useTranslation()
  const codes = useCodes()
  const restricted = g.weekdays.some((d) => !d) || g.timeFrom !== null
  return (
    <Stack gap={2}>
      <Text size="sm" c="dimmed">
        {t('guestApp.validity', { from: fmtDateTimeShort(g.validFrom), to: fmtDateTimeShort(g.validTo) })}
      </Text>
      {restricted && (
        <Text size="sm" c="dimmed">
          {g.timeFrom && g.timeTo
            ? t('guests.validityRepeat', { days: codes.weekdaysText(g.weekdays), from: g.timeFrom, to: g.timeTo })
            : codes.weekdaysText(g.weekdays)}
        </Text>
      )}
      {g.opensLeft !== null && (
        <Text size="sm" c="dimmed">
          {t('guestApp.opensLeft', { n: g.opensLeft })}
        </Text>
      )}
    </Stack>
  )
}

function LinkError({ error }: { error: unknown }) {
  const { t } = useTranslation()
  if (error instanceof ApiError && error.status === 404)
    return (
      <Alert color="red" icon={<IconLinkOff />} title={t('guestApp.notFoundTitle')} mt="md">
        {t('guestApp.notFoundText')}
      </Alert>
    )
  return (
    <Alert color="red" icon={<IconAlertTriangle />} mt="md">
      {errorMessage(error)}
    </Alert>
  )
}
