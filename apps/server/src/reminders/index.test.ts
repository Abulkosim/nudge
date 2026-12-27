import { randomInt } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { expect, it } from 'vitest';
import { PrismaClient } from '../generated/prisma/client.js';
import { createItemsService } from '../items/index.js';
import { createRemindersService } from './index.js';
import { handleReminderJob } from './worker.js';

const at = (iso: string) => new Date(iso);
it.skipIf(!process.env.DATABASE_URL)(
  'closes items, replaces reminders on snooze and finds the ones missing a job',
  async () => {
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
    });
    const user = await prisma.user.create({
      data: {
        telegramId: -BigInt(randomInt(1, 2 ** 48 - 1)),
        timezone: 'Asia/Tashkent',
      },
    });
    const items = createItemsService(prisma);
    const reminders = createRemindersService(prisma);
    const open = async (what: string) => {
      const item = await prisma.item.create({
        data: {
          userId: user.id,
          what,
          expectedOn: at('2026-09-19'),
          status: 'open',
        },
      });
      await prisma.reminder.create({
        data: {
          itemId: item.id,
          scheduledFor: at('2026-09-19T04:00Z'),
          jobId: `job-${item.id}`,
          kind: 'scheduled',
        },
      });
      return item;
    };
    try {
      const first = await open('Design');
      const received = await items.receive(first.id, user.id);
      expect(received?.item.status).toBe('received');
      expect(received?.item.receivedAt).toBeInstanceOf(Date);
      expect(received?.jobIds).toEqual([`job-${first.id}`]);
      expect(
        await prisma.reminder.count({
          where: { itemId: first.id, status: 'cancelled' },
        }),
      ).toBe(1);
      expect(await items.receive(first.id, user.id)).toBeNull();
      expect(await items.receive(first.id, 'wrong-user')).toBeNull();

      const second = await open('Invoice');
      expect(
        await items.snooze(second.id, 'wrong-user', at('2026-09-20T04:00Z')),
      ).toBeNull();
      const snoozed = await items.snooze(
        second.id,
        user.id,
        at('2026-09-20T04:00Z'),
      );
      expect(snoozed?.jobIds).toEqual([`job-${second.id}`]);
      expect(snoozed?.reminder).toMatchObject({
        kind: 'snooze',
        status: 'pending',
        jobId: null,
      });
      const again = await items.snooze(
        second.id,
        user.id,
        at('2026-09-20T04:00Z'),
      );
      expect(again?.reminder.id).toBe(snoozed?.reminder.id);
      expect(again?.jobIds).toEqual([]);
      expect(
        await prisma.reminder.count({
          where: { itemId: second.id, status: 'pending' },
        }),
      ).toBe(1);

      expect((await items.askSnoozeDate(second.id, user.id))?.awaiting).toBe(
        'snooze_on',
      );
      const third = await open('Approval');
      await items.askSnoozeDate(third.id, user.id);
      expect((await items.findSnoozeQuestion(user.id))?.id).toBe(third.id);
      expect((await items.find(second.id, user.id))?.awaiting).toBeNull();
      expect(await items.clearSnoozeQuestion(user.id)).toBe(true);
      expect(await items.clearSnoozeQuestion(user.id)).toBe(false);
      expect(await items.findSnoozeQuestion(user.id)).toBeNull();
      expect(await items.askSnoozeDate(first.id, user.id)).toBeNull();

      const thirdReminder = await prisma.reminder.findFirstOrThrow({
        where: { itemId: third.id },
      });
      const missing = await reminders.pendingWithoutJob();
      expect(missing.map((row) => row.id)).toContain(snoozed!.reminder.id);
      expect(missing.map((row) => row.id)).not.toContain(thirdReminder.id);
      expect(
        missing.every((row) => row.jobId === null && row.status === 'pending'),
      ).toBe(true);
      expect(await reminders.setJobId(snoozed!.reminder.id, 'job-x')).toBe(
        'job-x',
      );
      expect(await reminders.setJobId(snoozed!.reminder.id, 'job-y')).toBe(
        'job-x',
      );
      const sentAt = at('2026-09-20T04:00Z');
      await reminders.markSent(snoozed!.reminder, sentAt, null);
      expect(await reminders.find(snoozed!.reminder.id)).toMatchObject({
        status: 'sent',
        sentAt,
      });
      await reminders.markFailed(snoozed!.reminder.id);
      expect((await reminders.find(snoozed!.reminder.id))?.status).toBe('sent');
      const scheduledFor = at('2026-09-21T04:00Z');
      const repeat = await reminders.markSent(
        thirdReminder,
        sentAt,
        scheduledFor,
      );
      expect(repeat).toMatchObject({
        kind: 'repeat',
        status: 'pending',
        scheduledFor,
      });
      expect((await reminders.load(repeat!.id))?.item.user.id).toBe(user.id);
      expect(
        await reminders.markSent(thirdReminder, sentAt, scheduledFor),
      ).toBeNull();
    } finally {
      await prisma.reminder.deleteMany({
        where: { item: { userId: user.id } },
      });
      await prisma.item.deleteMany({ where: { userId: user.id } });
      await prisma.user.delete({ where: { id: user.id } });
      await prisma.$disconnect();
    }
  },
);
it.skipIf(!process.env.DATABASE_URL)(
  'does not book a repeat when the user snoozes during delivery',
  async () => {
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
    });
    const user = await prisma.user.create({
      data: {
        telegramId: -BigInt(randomInt(1, 2 ** 48 - 1)),
        timezone: 'Asia/Tashkent',
      },
    });
    const items = createItemsService(prisma);
    const reminders = createRemindersService(prisma);
    try {
      const original = await prisma.reminder.create({
        data: {
          item: {
            create: { userId: user.id, what: 'Contract', status: 'open' },
          },
          scheduledFor: at('2026-09-19T04:00Z'),
          jobId: 'job-original',
        },
      });
      const handle = handleReminderJob({
        reminders,
        scheduler: { enqueue: async () => 'job-repeat' },
        sender: {
          sendMessage: () =>
            items.snooze(original.itemId, user.id, at('2026-09-22T04:00Z')),
        },
        logger: { error: () => {} },
        now: () => original.scheduledFor,
      });
      await handle({
        id: original.jobId!,
        data: { reminderId: original.id },
        retryCount: 0,
        retryLimit: 5,
      });
      const pending = await prisma.reminder.findMany({
        where: { itemId: original.itemId, status: 'pending' },
      });
      expect(pending.map((row) => row.kind)).toEqual(['snooze']);
    } finally {
      await prisma.reminder.deleteMany({
        where: { item: { userId: user.id } },
      });
      await prisma.item.deleteMany({ where: { userId: user.id } });
      await prisma.user.delete({ where: { id: user.id } });
      await prisma.$disconnect();
    }
  },
);
