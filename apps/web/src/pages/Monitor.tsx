import { Avatar, Badge, Card, Grid, Group, Image, Select, Stack, Switch, Text, Title } from '@mantine/core'
import { IconUser } from '@tabler/icons-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { eventCard, isPersonAccess } from '@uhppote-desk/shared'
import { EventsTable, GrantedBadge, PageHeader } from '../components/common'
import { useCodes } from '../lib/codes'
import { fmtDateTime } from '../lib/format'
import { useLive } from '../lib/live'
import { useControllers } from '../lib/queries'

/** Live monitor of swipes, with the photo of the last person (like the original software's "Monitor"). */
export function MonitorPage() {
  const { t } = useTranslation()
  const codes = useCodes()
  const live = useLive()
  const controllers = useControllers()
  const [controllerId, setControllerId] = useState<string | null>(null)
  const [onlySwipes, setOnlySwipes] = useState(false)

  const events = useMemo(
    () =>
      live.events.filter(
        (e) => (!controllerId || e.controllerId === Number(controllerId)) && (!onlySwipes || isPersonAccess(e)),
      ),
    [live.events, controllerId, onlySwipes],
  )
  // the last card swipe, or opening by a person's pass (a virtual card)
  const last = events.find(isPersonAccess)

  return (
    <>
      <PageHeader
        title={t('monitor.title')}
        description={t('monitor.description')}
        actions={
          <>
            <Select
              placeholder={t('monitor.allControllers')}
              clearable
              data={(controllers.data ?? []).map((c) => ({ value: String(c.id), label: c.name }))}
              value={controllerId}
              onChange={setControllerId}
              w={220}
            />
            <Switch
              label={t('monitor.swipesOnly')}
              checked={onlySwipes}
              onChange={(e) => setOnlySwipes(e.currentTarget.checked)}
            />
          </>
        }
      />
      <Grid>
        <Grid.Col span={{ base: 12, md: 4 }}>
          <Card withBorder>
            <Title order={5} mb="sm">
              {t('monitor.lastSwipe')}
            </Title>
            {last ? (
              <Stack align="center" gap="xs">
                {last.personId ? (
                  <Avatar src={`/api/people/${last.personId}/photo`} size={160} radius="md">
                    <IconUser size={80} />
                  </Avatar>
                ) : (
                  <Avatar size={160} radius="md">
                    <IconUser size={80} />
                  </Avatar>
                )}
                <Text fw={700} size="xl" ta="center">
                  {last.personName ?? t('monitor.unregisteredCard')}
                </Text>
                <Text c="dimmed" ta="center">
                  {eventCard(last) > 0
                    ? `${t('monitor.cardN', { n: last.card })}${last.cardDescription ? ` · ${last.cardDescription}` : ''}`
                    : last.openedBy && codes.openedBy(last.openedBy)}
                </Text>
                <GrantedBadge granted={last.granted} />
                <Text size="sm">{codes.reason(last.reason)}</Text>
                <Group gap="xs">
                  <Badge variant="light">{last.doorName ?? t('common.doorN', { n: last.door })}</Badge>
                  <Badge variant="outline">{codes.direction(last.direction)}</Badge>
                  {last.plate && (
                    <Badge variant="outline" color="gray" className="mono" radius="sm">
                      {last.plate}
                    </Badge>
                  )}
                </Group>
                {last.hasPhoto && (
                  <Image src={`/api/events/${last.id}/photo`} alt={last.plate ?? ''} radius="sm" mt="xs" />
                )}
                <Text size="sm" className="mono">
                  {fmtDateTime(last.timestamp)}
                </Text>
              </Stack>
            ) : (
              <Text c="dimmed" ta="center" py="xl">
                {t('monitor.waiting')}
              </Text>
            )}
          </Card>
        </Grid.Col>
        <Grid.Col span={{ base: 12, md: 8 }}>
          <Card withBorder>
            <Title order={5} mb="sm">
              {t('monitor.sessionEvents', { n: events.length })}
            </Title>
            <EventsTable events={events} />
          </Card>
        </Grid.Col>
      </Grid>
    </>
  )
}
