import {
  Badge,
  Button,
  Card,
  Group,
  Image,
  Modal,
  NumberInput,
  Select,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
} from '@mantine/core'
import { IconCamera, IconDoorEnter, IconEdit } from '@tabler/icons-react'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DoorDto, DoorPresence } from '@uhppote-desk/shared'
import { DOOR_MODES, DOOR_PRESENCE } from '@uhppote-desk/shared'
import { IconButton, PageHeader } from '../components/common'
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
                    <Table.Td>{d.name}</Table.Td>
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
            <Button onClick={() => void save()}>{t('controllerDetail.saveAndSend')}</Button>
          </Stack>
        )}
      </Modal>
    </>
  )
}
