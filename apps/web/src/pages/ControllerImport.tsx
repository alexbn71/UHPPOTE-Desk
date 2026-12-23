import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Collapse,
  FileInput,
  Group,
  Loader,
  ScrollArea,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core'
import { modals } from '@mantine/modals'
import { IconAlertTriangle, IconCheck, IconDatabaseImport, IconFile } from '@tabler/icons-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ImportCardDto, ImportMatch, ImportPreviewDto, ImportResultDto } from '@uhppote-desk/shared'
import { api, notifyError } from '../lib/api'
import { useAuth } from '../lib/auth'
import { useCodes } from '../lib/codes'
import { fmtDate } from '../lib/format'

const MATCH_COLOR: Record<ImportMatch, string> = {
  existing: 'blue',
  code: 'teal',
  file: 'green',
  placeholder: 'orange',
}

const PROFILE_COLOR = { new: 'green', same: 'gray', conflict: 'orange' } as const

/** Above this many cards the table gets a filter. */
const FILTER_FROM = 20

/** Queries that change after an import. */
const INVALIDATE = [
  'people',
  'person',
  'cards',
  'cards-unknown',
  'departments',
  'doors',
  'mobile-doors',
  'time-profiles',
  'permissions',
  'controllers',
  'controller',
  'controller-info',
  'controller-import-check',
  'settings',
  'sync-history',
]

/** Notice at the top of the controller page: cards on the controller that UHPPOTE Desk does not know yet. */
export function ImportNotice({ id, enabled, onImport }: { id: number; enabled: boolean; onImport: () => void }) {
  const { t } = useTranslation()
  const { can } = useAuth()
  // fails when the controller is offline: then nothing is shown
  const check = useQuery({
    queryKey: ['controller-import-check', id],
    queryFn: () => api.get<{ controllerCards: number; configuredCards: number }>(`/controllers/${id}/import/check`),
    retry: false,
    enabled: enabled && can('admin'),
    staleTime: 60_000,
  })
  const d = check.data
  if (!d || d.controllerCards === 0 || d.configuredCards !== 0) return null
  return (
    <Alert color="orange" icon={<IconAlertTriangle />} title={t('controllerImport.noticeTitle')} mb="md">
      <Stack gap="sm" align="flex-start">
        <Text size="sm">{t('controllerImport.notice', { n: d.controllerCards })}</Text>
        <Button size="xs" variant="light" color="orange" onClick={onImport}>
          {t('controllerImport.noticeButton')}
        </Button>
      </Stack>
    </Alert>
  )
}

export function ControllerImportPanel({ id }: { id: number }) {
  const { t } = useTranslation()
  const codes = useCodes()
  const qc = useQueryClient()
  const [file, setFile] = useState<File | null>(null)
  const [reading, setReading] = useState(false)
  const [applying, setApplying] = useState(false)
  const [preview, setPreview] = useState<ImportPreviewDto | null>(null)
  const [result, setResult] = useState<ImportResultDto | null>(null)
  const [doorNames, setDoorNames] = useState(true)
  const [importOthers, setImportOthers] = useState(false)
  const [showOthers, setShowOthers] = useState(false)
  const [filter, setFilter] = useState('')

  /** Permissions of a card as compact text: "1 ✓ / 2 profile 3". */
  const doorsText = (card: ImportCardDto): string => {
    const parts: string[] = []
    card.doors.forEach((p, i) => {
      if (p === null) return
      parts.push(
        p === 1
          ? t('controllerImport.doorAlways', { door: i + 1 })
          : t('controllerImport.doorProfile', { door: i + 1, profile: p }),
      )
    })
    return parts.length ? parts.join(' / ') : '—'
  }

  const read = async () => {
    setReading(true)
    setResult(null)
    try {
      const p = file
        ? await api.upload<ImportPreviewDto>(`/controllers/${id}/import/preview`, file)
        : await api.post<ImportPreviewDto>(`/controllers/${id}/import/preview`, {})
      setPreview(p)
      setDoorNames(true)
      setImportOthers(false)
      setShowOthers(false)
      setFilter('')
    } catch (err) {
      notifyError(err)
    } finally {
      setReading(false)
    }
  }

  const apply = async (p: ImportPreviewDto, others: boolean, names: boolean) => {
    setApplying(true)
    try {
      const r = await api.post<ImportResultDto>(`/controllers/${id}/import/apply`, {
        importId: p.importId,
        importOthers: others,
        doorNames: names,
      })
      setResult(r)
      setPreview(null)
      for (const key of INVALIDATE) void qc.invalidateQueries({ queryKey: [key] })
    } catch (err) {
      notifyError(err)
    } finally {
      setApplying(false)
    }
  }

  const confirmApply = (p: ImportPreviewDto) => {
    const others = importOthers && p.others.length > 0
    const names = doorNames && p.doors.some((d) => d.newName)
    modals.openConfirmModal({
      title: t('controllerImport.confirmTitle'),
      children: (
        <Text size="sm">
          {t('controllerImport.confirmText', { n: p.cards.length })}
          {others ? ' ' + t('controllerImport.confirmOthers', { n: p.others.length }) : ''}
        </Text>
      ),
      labels: { confirm: t('controllerImport.import'), cancel: t('common.cancel') },
      onConfirm: () => void apply(p, others, names),
    })
  }

  const filteredCards = useMemo(() => {
    if (!preview) return []
    const q = filter.trim().toLowerCase()
    if (!q) return preview.cards
    return preview.cards.filter((c) =>
      [String(c.card), c.name, c.code, c.department ?? ''].some((v) => v.toLowerCase().includes(q)),
    )
  }, [preview, filter])

  const counts = useMemo(() => {
    const m: Record<ImportMatch, number> = { existing: 0, code: 0, file: 0, placeholder: 0 }
    const pr = { new: 0, same: 0, conflict: 0 }
    for (const c of preview?.cards ?? []) m[c.match]++
    for (const p of preview?.profiles ?? []) pr[p.status]++
    return { m, pr }
  }, [preview])

  const syncPlace = { sync: t('nav.sync'), compare: t('sync.compare') }

  return (
    <Stack>
      <Card withBorder>
        <Title order={5} mb="xs">
          {t('controllerImport.title')}
        </Title>
        <Stack gap="sm">
          <Text size="sm">{t('controllerImport.intro')}</Text>
          <Text size="sm" c="dimmed">
            {t('controllerImport.fileIntro')}
          </Text>
          <Group align="flex-end" wrap="wrap">
            <FileInput
              style={{ flex: '1 1 260px', maxWidth: 480 }}
              label={t('controllerImport.fileLabel')}
              placeholder={t('controllerImport.filePlaceholder')}
              accept=".mdb"
              clearable
              leftSection={<IconFile size={16} />}
              value={file}
              onChange={setFile}
              disabled={reading || applying}
            />
            <Button
              leftSection={<IconDatabaseImport size={16} />}
              loading={reading}
              disabled={applying}
              onClick={() => void read()}
            >
              {preview ? t('controllerImport.readAgain') : t('controllerImport.read')}
            </Button>
          </Group>
          {reading && (
            <Group gap="sm" wrap="nowrap">
              <Loader size="sm" />
              <Text size="sm">{t('controllerImport.reading')}</Text>
            </Group>
          )}
        </Stack>
      </Card>

      {result && (
        <Alert color="green" icon={<IconCheck />} title={t('controllerImport.done')}>
          <Stack gap={4}>
            <Text size="sm">{t('controllerImport.result', { ...result })}</Text>
            {result.others > 0 && <Text size="sm">{t('controllerImport.resultOthers', { n: result.others })}</Text>}
            <Text size="sm" fw={500}>
              {result.differences === 0
                ? t('controllerImport.aligned')
                : result.differences === null
                  ? t('controllerImport.compareLater', syncPlace)
                  : t('controllerImport.differences', { n: result.differences, ...syncPlace })}
            </Text>
          </Stack>
        </Alert>
      )}

      {preview && !reading && (
        <>
          <Card withBorder>
            <Title order={5} mb="xs">
              {t('controllerImport.summary')}
            </Title>
            <Stack gap="sm">
              <Group gap="xs">
                <Badge variant="light">{t('controllerImport.countCards', { n: preview.cards.length })}</Badge>
                <Badge variant="light" color={MATCH_COLOR.file}>
                  {t('controllerImport.countFile', { n: counts.m.file })}
                </Badge>
                <Badge variant="light" color={MATCH_COLOR.existing}>
                  {t('controllerImport.countExisting', { n: counts.m.existing })}
                </Badge>
                {counts.m.code > 0 && (
                  <Badge variant="light" color={MATCH_COLOR.code}>
                    {t('controllerImport.countCode', { n: counts.m.code })}
                  </Badge>
                )}
                <Badge variant="light" color={MATCH_COLOR.placeholder}>
                  {t('controllerImport.countPlaceholder', { n: counts.m.placeholder })}
                </Badge>
                <Badge variant="light" color="grape">
                  {t('controllerImport.countProfiles', {
                    new: counts.pr.new,
                    same: counts.pr.same,
                    conflict: counts.pr.conflict,
                  })}
                </Badge>
                <Badge variant="light" color="gray">
                  {t('controllerImport.countDoors', { n: preview.doors.length })}
                </Badge>
              </Group>
              {preview.file ? (
                <Text size="sm" c="dimmed">
                  {t('controllerImport.fileRead', { name: preview.file.name, n: preview.file.people })}
                </Text>
              ) : (
                <Text size="sm" c="dimmed">
                  {t('controllerImport.noFile')}
                </Text>
              )}
            </Stack>
          </Card>

          {preview.warnings.length > 0 && (
            <Alert color="yellow" icon={<IconAlertTriangle />} title={t('controllerImport.warningsTitle')}>
              <ScrollArea.Autosize mah={200} type="auto">
                <Stack gap={4}>
                  {preview.warnings.map((w, i) => (
                    <Text key={i} size="sm">
                      {t(`controllerImport.warnings.${w.code}` as 'controllerImport.warnings.profileConflict', {
                        ...w.params,
                        defaultValue: w.code,
                      })}
                    </Text>
                  ))}
                </Stack>
              </ScrollArea.Autosize>
            </Alert>
          )}

          <Card withBorder>
            <Group justify="space-between" mb="xs" wrap="wrap">
              <Title order={5}>{t('controllerImport.cardsTitle')}</Title>
              {preview.cards.length > FILTER_FROM && (
                <TextInput
                  size="xs"
                  w={{ base: '100%', sm: 300 }}
                  placeholder={t('controllerImport.filter')}
                  value={filter}
                  onChange={(e) => setFilter(e.currentTarget.value)}
                />
              )}
            </Group>
            {preview.cards.length === 0 ? (
              <Text size="sm" c="dimmed">
                {t('controllerImport.noCards')}
              </Text>
            ) : (
              <>
                <ScrollArea.Autosize mah={480} type="auto">
                  <Table striped highlightOnHover miw={760}>
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th>{t('common.card')}</Table.Th>
                        <Table.Th>{t('common.person')}</Table.Th>
                        <Table.Th>{t('controllerImport.colCode')}</Table.Th>
                        <Table.Th>{t('controllerImport.colDepartment')}</Table.Th>
                        <Table.Th>{t('controllerImport.colMatch')}</Table.Th>
                        <Table.Th>{t('controllerImport.colDoors')}</Table.Th>
                        <Table.Th>{t('common.validity')}</Table.Th>
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {filteredCards.map((c) => (
                        <Table.Tr key={c.card}>
                          <Table.Td className="mono">{c.card}</Table.Td>
                          <Table.Td>{c.name}</Table.Td>
                          <Table.Td>{c.code || '—'}</Table.Td>
                          <Table.Td>{c.department ?? '—'}</Table.Td>
                          <Table.Td>
                            <Badge variant="light" color={MATCH_COLOR[c.match]}>
                              {t(`controllerImport.match.${c.match}`)}
                            </Badge>
                          </Table.Td>
                          <Table.Td style={{ whiteSpace: 'nowrap' }}>{doorsText(c)}</Table.Td>
                          <Table.Td style={{ whiteSpace: 'nowrap' }}>
                            {fmtDate(c.from)} – {fmtDate(c.to)}
                          </Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </ScrollArea.Autosize>
                {filter.trim() && (
                  <Text size="xs" c="dimmed" mt="xs">
                    {t('controllerImport.shown', { shown: filteredCards.length, total: preview.cards.length })}
                  </Text>
                )}
              </>
            )}
          </Card>

          {preview.profiles.length > 0 && (
            <Card withBorder>
              <Title order={5} mb="xs">
                {t('controllerImport.profilesTitle')}
              </Title>
              <ScrollArea.Autosize mah={320} type="auto">
                <Table striped>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>{t('controllerImport.colId')}</Table.Th>
                      <Table.Th>{t('common.name')}</Table.Th>
                      <Table.Th>{t('common.status')}</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {preview.profiles.map((p) => (
                      <Table.Tr key={p.id}>
                        <Table.Td className="mono">{p.id}</Table.Td>
                        <Table.Td>{p.name}</Table.Td>
                        <Table.Td>
                          <Badge variant="light" color={PROFILE_COLOR[p.status]}>
                            {t(`controllerImport.profileStatus.${p.status}`)}
                          </Badge>
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </ScrollArea.Autosize>
            </Card>
          )}

          {preview.doors.length > 0 && (
            <Card withBorder>
              <Title order={5} mb="xs">
                {t('controllerImport.doorsTitle')}
              </Title>
              <ScrollArea type="auto">
                <Table striped miw={480}>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>{t('common.door')}</Table.Th>
                      <Table.Th>{t('common.name')}</Table.Th>
                      <Table.Th>{t('controllerDetail.colMode')}</Table.Th>
                      <Table.Th>{t('controllerDetail.colDelay')}</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {preview.doors.map((d) => (
                      <Table.Tr key={d.door}>
                        <Table.Td>{d.door}</Table.Td>
                        <Table.Td>
                          {d.newName && d.newName !== d.name ? (
                            <>
                              <Text span size="sm" c="dimmed">
                                {d.name}
                              </Text>
                              {' → '}
                              <Text span size="sm" fw={500}>
                                {d.newName}
                              </Text>
                            </>
                          ) : (
                            d.name
                          )}
                        </Table.Td>
                        <Table.Td>{codes.doorMode(d.mode)}</Table.Td>
                        <Table.Td>{t('common.seconds', { n: d.delay })}</Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </ScrollArea>
            </Card>
          )}

          <Card withBorder>
            <Stack gap="sm">
              {preview.doors.some((d) => d.newName) && (
                <Checkbox
                  label={t('controllerImport.renameDoors')}
                  checked={doorNames}
                  onChange={(e) => setDoorNames(e.currentTarget.checked)}
                />
              )}
              {preview.others.length > 0 && (
                <Stack gap={4}>
                  <Checkbox
                    label={t('controllerImport.importOthers', { n: preview.others.length })}
                    checked={importOthers}
                    onChange={(e) => setImportOthers(e.currentTarget.checked)}
                  />
                  <Button
                    variant="subtle"
                    size="compact-xs"
                    style={{ alignSelf: 'flex-start' }}
                    onClick={() => setShowOthers((v) => !v)}
                  >
                    {showOthers ? t('controllerImport.hideOthers') : t('controllerImport.showOthers')}
                  </Button>
                  <Collapse expanded={showOthers}>
                    <ScrollArea.Autosize mah={300} type="auto">
                      <Table striped miw={480}>
                        <Table.Thead>
                          <Table.Tr>
                            <Table.Th>{t('controllerImport.colCode')}</Table.Th>
                            <Table.Th>{t('common.name')}</Table.Th>
                            <Table.Th>{t('common.card')}</Table.Th>
                            <Table.Th>{t('controllerImport.colDepartment')}</Table.Th>
                          </Table.Tr>
                        </Table.Thead>
                        <Table.Tbody>
                          {preview.others.map((o, i) => (
                            <Table.Tr key={`${o.code}-${i}`}>
                              <Table.Td>{o.code || '—'}</Table.Td>
                              <Table.Td>{o.name}</Table.Td>
                              <Table.Td className="mono">{o.card ?? '—'}</Table.Td>
                              <Table.Td>{o.department ?? '—'}</Table.Td>
                            </Table.Tr>
                          ))}
                        </Table.Tbody>
                      </Table>
                    </ScrollArea.Autosize>
                  </Collapse>
                </Stack>
              )}
              <Text size="sm" c="dimmed">
                {t('controllerImport.applyInfo')}
              </Text>
              <Group>
                <Button
                  leftSection={<IconDatabaseImport size={16} />}
                  loading={applying}
                  onClick={() => confirmApply(preview)}
                >
                  {t('controllerImport.import')}
                </Button>
              </Group>
            </Stack>
          </Card>
        </>
      )}
    </Stack>
  )
}
