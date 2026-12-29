import {
  Badge,
  Box,
  Button,
  Card,
  Code,
  Divider,
  Group,
  Image,
  Modal,
  NumberInput,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core'
import { modals } from '@mantine/modals'
import {
  IconCamera,
  IconCopy,
  IconCurrentLocation,
  IconDoorEnter,
  IconEdit,
  IconMapPin,
  IconNfc,
  IconPrinter,
  IconRefresh,
  IconWifi,
} from '@tabler/icons-react'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DoorDto, DoorGuestRules, DoorGuestTagDto, DoorPresence } from '@uhppote-desk/shared'
import { DOOR_MODES, DOOR_PRESENCE, GUEST_RADIUS_MAX, GUEST_RADIUS_MIN } from '@uhppote-desk/shared'
import { IconButton, PageHeader } from '../components/common'
import { CopyButton } from '../components/CopyButton'
import { api, notifyError, notifyOk } from '../lib/api'
import { useAuth } from '../lib/auth'
import { useCodes } from '../lib/codes'
import { useLive } from '../lib/live'
import { useControllers } from '../lib/queries'
import { openDoorWithConfirm } from './Dashboard'

export function DoorsPage() {
  const { t } = useTranslation()
  const codes = useCodes()
  const qc = useQueryClient()
  const { can } = useAuth()
  const live = useLive()
  const controllers = useControllers()
  const [edit, setEdit] = useState<DoorDto | null>(null)
  /** Camera address of the door being edited (read separately: it may hold a password). */
  const [camera, setCamera] = useState<{ url: string; saved: string } | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [testing, setTesting] = useState(false)

  const clearPreview = () =>
    setPreview((p) => {
      if (p) URL.revokeObjectURL(p)
      return null
    })
  const openEdit = (d: DoorDto) => {
    setEdit(d)
    setCamera(null)
    clearPreview()
    api
      .get<{ url: string }>(`/doors/${d.id}/camera`)
      .then((r) => setCamera({ url: r.url, saved: r.url }))
      .catch(notifyError)
  }
  const closeEdit = () => {
    setEdit(null)
    clearPreview()
  }
  const testCamera = async () => {
    if (!camera?.url) return
    setTesting(true)
    try {
      const url = await api.image('/doors/camera/test', { url: camera.url })
      clearPreview()
      setPreview(url)
    } catch (err) {
      clearPreview()
      notifyError(err)
    } finally {
      setTesting(false)
    }
  }

  const save = async () => {
    if (!edit) return
    try {
      if (camera && camera.url.trim() !== camera.saved) await api.put(`/doors/${edit.id}/camera`, { url: camera.url })
      const saved = controllers.data?.flatMap((c) => c.doors).find((d) => d.id === edit.id)
      if (JSON.stringify(saved?.guestRules) !== JSON.stringify(edit.guestRules))
        await api.put(`/doors/${edit.id}/guest-rules`, edit.guestRules)
      const r = await api.put<{ pushError: string | null }>(`/doors/${edit.id}`, {
        name: edit.name,
        active: edit.active,
        attendance: edit.attendance,
        presence: edit.presence,
        mode: edit.mode,
        delay: edit.delay,
      })
      if (r.pushError) notifyError(new Error(t('doors.savedNotSent', { error: r.pushError })))
      else notifyOk(t('doors.saved'))
      closeEdit()
      void qc.invalidateQueries({ queryKey: ['controllers'] })
      void qc.invalidateQueries({ queryKey: ['doors'] })
    } catch (err) {
      notifyError(err)
    }
  }

  return (
    <>
      <PageHeader title={t('doors.title')} description={t('doors.description')} />
      {(controllers.data ?? []).map((c) => (
        <Card withBorder key={c.id} mb="md">
          <Text fw={700} mb="xs">
            {c.name}
          </Text>
          <Table>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('doors.colNumber')}</Table.Th>
                <Table.Th>{t('doors.colName')}</Table.Th>
                <Table.Th>{t('doors.colMode')}</Table.Th>
                <Table.Th>{t('doors.colOpening')}</Table.Th>
                <Table.Th>{t('doors.colState')}</Table.Th>
                <Table.Th>{t('doors.colAttendance')}</Table.Th>
                <Table.Th>{t('doors.colPresence')}</Table.Th>
                <Table.Th>{t('doors.colCamera')}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {c.doors.map((d) => {
                const st = live.states[c.id]?.doors.find((x) => x.door === d.door)
                return (
                  <Table.Tr key={d.id} opacity={d.active ? 1 : 0.5}>
                    <Table.Td>{d.door}</Table.Td>
                    <Table.Td>
                      <Group gap={6} wrap="nowrap">
                        {d.name}
                        <GuestRuleIcons rules={d.guestRules} />
                      </Group>
                    </Table.Td>
                    <Table.Td>{codes.doorMode(d.mode)}</Table.Td>
                    <Table.Td>{t('common.seconds', { n: d.delay })}</Table.Td>
                    <Table.Td>
                      {st ? (
                        <Badge color={st.open ? 'orange' : 'teal'} variant="light">
                          {st.open ? t('dashboard.doorOpen') : t('dashboard.doorClosed')}
                        </Badge>
                      ) : (
                        '—'
                      )}
                    </Table.Td>
                    <Table.Td>{d.attendance ? <Badge variant="light">{t('common.yes')}</Badge> : '—'}</Table.Td>
                    <Table.Td>{d.presence === 'none' ? '—' : t(`doors.presence.${d.presence}`)}</Table.Td>
                    <Table.Td>
                      {d.hasCamera ? <IconCamera size={16} aria-label={t('doors.colCamera')} /> : '—'}
                    </Table.Td>
                    <Table.Td>
                      <Group gap={4} justify="flex-end">
                        {can('operator') && d.active && (
                          <Button
                            size="compact-xs"
                            variant="light"
                            leftSection={<IconDoorEnter size={14} />}
                            onClick={() => openDoorWithConfirm(d)}
                          >
                            {t('doors.open')}
                          </Button>
                        )}
                        {can('admin') && (
                          <IconButton label={t('common.edit')} onClick={() => openEdit(d)}>
                            <IconEdit size={16} />
                          </IconButton>
                        )}
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                )
              })}
            </Table.Tbody>
          </Table>
        </Card>
      ))}
      <Modal opened={!!edit} onClose={closeEdit} title={t('doors.editTitle')} size="lg">
        {edit && (
          <Stack>
            <TextInput
              label={t('common.name')}
              value={edit.name}
              onChange={(e) => setEdit({ ...edit, name: e.currentTarget.value })}
            />
            <Select
              label={t('doors.mode')}
              data={DOOR_MODES.map((m) => ({ value: String(m), label: codes.doorMode(m) }))}
              value={String(edit.mode)}
              onChange={(v) => setEdit({ ...edit, mode: Number(v) })}
            />
            <NumberInput
              label={t('doors.delay')}
              min={0}
              max={255}
              value={edit.delay}
              onChange={(v) => setEdit({ ...edit, delay: Number(v) || 0 })}
            />
            <Switch
              label={t('doors.activeSwitch')}
              checked={edit.active}
              onChange={(e) => setEdit({ ...edit, active: e.currentTarget.checked })}
            />
            <Switch
              label={t('doors.attendanceSwitch')}
              checked={edit.attendance}
              onChange={(e) => setEdit({ ...edit, attendance: e.currentTarget.checked })}
            />
            <Select
              label={t('doors.presenceLabel')}
              description={t('doors.presenceHint')}
              data={DOOR_PRESENCE.map((p) => ({ value: p, label: t(`doors.presence.${p}`) }))}
              value={edit.presence}
              onChange={(v) => setEdit({ ...edit, presence: (v ?? 'entry') as DoorPresence })}
              allowDeselect={false}
            />
            <Group align="flex-end" gap="xs" wrap="nowrap">
              <TextInput
                style={{ flex: 1 }}
                label={t('doors.cameraLabel')}
                description={t('doors.cameraHint')}
                placeholder="http://frigate:5000/api/gate/latest.jpg"
                value={camera?.url ?? ''}
                disabled={!camera}
                onChange={(e) => {
                  const url = e.currentTarget.value
                  setCamera((c) => (c ? { ...c, url } : c))
                }}
              />
              <Button
                variant="default"
                leftSection={<IconCamera size={16} />}
                loading={testing}
                disabled={!camera?.url}
                onClick={() => void testCamera()}
              >
                {t('doors.cameraTest')}
              </Button>
            </Group>
            {preview && <Image src={preview} alt={t('doors.cameraLabel')} radius="sm" />}
            <GuestRulesEditor
              doorId={edit.id}
              doorName={edit.name}
              rules={edit.guestRules}
              onChange={(guestRules) => setEdit({ ...edit, guestRules })}
            />
            <Button onClick={() => void save()}>{t('controllerDetail.saveAndSend')}</Button>
          </Stack>
        )}
      </Modal>
    </>
  )
}

/** Small icons next to the door name: the rules of where a guest pass may open it. */
function GuestRuleIcons({ rules }: { rules: DoorGuestRules }) {
  const { t } = useTranslation()
  return (
    <>
      {rules.localOnly && (
        <Tooltip label={t('doors.guestLocalOnly')}>
          <IconWifi size={14} color="var(--mantine-color-dimmed)" aria-label={t('doors.guestLocalOnly')} />
        </Tooltip>
      )}
      {rules.location && (
        <Tooltip label={t('doors.guestNear', { m: rules.location.radius })}>
          <IconMapPin
            size={14}
            color="var(--mantine-color-dimmed)"
            aria-label={t('doors.guestNear', { m: rules.location.radius })}
          />
        </Tooltip>
      )}
      {rules.tagOnly && (
        <Tooltip label={t('doors.guestTagOnly')}>
          <IconNfc size={14} color="var(--mantine-color-dimmed)" aria-label={t('doors.guestTagOnly')} />
        </Tooltip>
      )}
    </>
  )
}

/** Where a guest pass may open the door: local network, near the door, only from the tag at the door. */
function GuestRulesEditor({
  doorId,
  doorName,
  rules,
  onChange,
}: {
  doorId: number
  doorName: string
  rules: DoorGuestRules
  onChange: (r: DoorGuestRules) => void
}) {
  const { t } = useTranslation()
  const [tag, setTag] = useState<DoorGuestTagDto | null>(null)
  const [locating, setLocating] = useState(false)
  const location = rules.location

  const here = () => {
    if (!('geolocation' in navigator)) return notifyError(new Error(t('doors.guestNoGeolocation')))
    setLocating(true)
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLocating(false)
        onChange({
          ...rules,
          location: {
            lat: Math.round(p.coords.latitude * 1e6) / 1e6,
            lon: Math.round(p.coords.longitude * 1e6) / 1e6,
            radius: location?.radius ?? 100,
          },
        })
      },
      (err) => {
        setLocating(false)
        notifyError(new Error(t('doors.guestNoGeolocation') + ` (${err.message})`))
      },
      { enableHighAccuracy: true, timeout: 15_000 },
    )
  }

  const showTag = () => api.get<DoorGuestTagDto>(`/doors/${doorId}/guest-tag`).then(setTag).catch(notifyError)
  const newTag = () =>
    modals.openConfirmModal({
      title: t('doors.guestTagNew'),
      children: <Text size="sm">{t('doors.guestTagNewConfirm')}</Text>,
      labels: { confirm: t('doors.guestTagNew'), cancel: t('common.cancel') },
      confirmProps: { color: 'red' },
      onConfirm: () => void api.post<DoorGuestTagDto>(`/doors/${doorId}/guest-tag`).then(setTag).catch(notifyError),
    })
  const print = () => {
    if (!tag) return
    const w = window.open('', '_blank', 'width=480,height=640')
    if (!w) return
    w.document.title = doorName
    const box = w.document.createElement('div')
    box.style.cssText = 'width:60mm;margin:10mm auto;font-family:sans-serif;text-align:center'
    box.innerHTML = tag.qr // generated by the server from the address
    const caption = w.document.createElement('p')
    caption.textContent = doorName
    box.appendChild(caption)
    w.document.body.appendChild(box)
    w.print()
  }

  return (
    <Stack gap="xs">
      <Divider mt="xs" />
      <Title order={6}>{t('doors.guestTitle')}</Title>
      <Text size="xs" c="dimmed">
        {t('doors.guestHint')}
      </Text>
      <Switch
        label={t('doors.guestLocalOnly')}
        description={t('doors.guestLocalOnlyHint')}
        checked={rules.localOnly}
        onChange={(e) => onChange({ ...rules, localOnly: e.currentTarget.checked })}
      />
      <Switch
        label={t('doors.guestLocation')}
        description={t('doors.guestLocationHint')}
        checked={location !== null}
        onChange={(e) =>
          e.currentTarget.checked
            ? onChange({ ...rules, location: { lat: 0, lon: 0, radius: 100 } })
            : onChange({ ...rules, location: null })
        }
      />
      {location && (
        <SimpleGrid cols={{ base: 1, sm: 3 }}>
          <NumberInput
            label={t('doors.guestLat')}
            decimalScale={6}
            min={-90}
            max={90}
            value={location.lat}
            onChange={(v) => onChange({ ...rules, location: { ...location, lat: Number(v) || 0 } })}
          />
          <NumberInput
            label={t('doors.guestLon')}
            decimalScale={6}
            min={-180}
            max={180}
            value={location.lon}
            onChange={(v) => onChange({ ...rules, location: { ...location, lon: Number(v) || 0 } })}
          />
          <NumberInput
            label={t('doors.guestRadius')}
            min={GUEST_RADIUS_MIN}
            max={GUEST_RADIUS_MAX}
            allowDecimal={false}
            suffix=" m"
            value={location.radius}
            onChange={(v) => onChange({ ...rules, location: { ...location, radius: Number(v) || GUEST_RADIUS_MIN } })}
          />
        </SimpleGrid>
      )}
      {location && (
        <Group gap="xs">
          <Button
            size="xs"
            variant="light"
            leftSection={<IconCurrentLocation size={14} />}
            loading={locating}
            onClick={here}
          >
            {t('doors.guestHere')}
          </Button>
          {location.lat !== 0 && (
            <Button
              size="xs"
              variant="subtle"
              component="a"
              href={`https://www.openstreetmap.org/?mlat=${location.lat}&mlon=${location.lon}#map=18/${location.lat}/${location.lon}`}
              target="_blank"
              rel="noopener noreferrer"
              leftSection={<IconMapPin size={14} />}
            >
              {t('doors.guestShowMap')}
            </Button>
          )}
        </Group>
      )}
      <Switch
        label={t('doors.guestTagOnly')}
        description={t('doors.guestTagOnlyHint')}
        checked={rules.tagOnly}
        onChange={(e) => onChange({ ...rules, tagOnly: e.currentTarget.checked })}
      />
      {!tag ? (
        <Group>
          <Button size="xs" variant="light" leftSection={<IconNfc size={14} />} onClick={() => void showTag()}>
            {t('doors.guestTagShow')}
          </Button>
        </Group>
      ) : (
        <Card withBorder padding="sm">
          <Stack gap="xs">
            <Text size="sm">{t('doors.guestTagInfo')}</Text>
            <Code block style={{ wordBreak: 'break-all', whiteSpace: 'pre-wrap' }}>
              {tag.link}
            </Code>
            <Box w={160} mx="auto" dangerouslySetInnerHTML={{ __html: tag.qr }} aria-label={t('doors.guestTagTitle')} />
            <Group gap="xs" justify="center">
              <CopyButton value={tag.link}>
                {({ copied, copy }) => (
                  <Button
                    size="xs"
                    variant="light"
                    color={copied ? 'green' : 'blue'}
                    leftSection={<IconCopy size={14} />}
                    onClick={copy}
                  >
                    {copied ? t('guests.copied') : t('guests.copyLink')}
                  </Button>
                )}
              </CopyButton>
              <Button size="xs" variant="light" leftSection={<IconPrinter size={14} />} onClick={print}>
                {t('doors.guestTagPrint')}
              </Button>
              <Button size="xs" variant="subtle" color="red" leftSection={<IconRefresh size={14} />} onClick={newTag}>
                {t('doors.guestTagNew')}
              </Button>
            </Group>
          </Stack>
        </Card>
      )}
    </Stack>
  )
}
