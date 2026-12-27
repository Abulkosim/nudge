import type { PrismaClient, Reminder } from '../generated/prisma/client.js';

export function createRemindersService(prisma: PrismaClient) {
  return {
    async find(reminderId: string): Promise<Reminder | null> {
      return prisma.reminder.findUnique({ where: { id: reminderId } });
    },
    async load(reminderId: string) {
      return prisma.reminder.findUnique({
        where: { id: reminderId },
        include: { item: { include: { user: true } } },
      });
    },
    async pendingWithoutJob(): Promise<Reminder[]> {
      return prisma.reminder.findMany({
        where: { status: 'pending', jobId: null },
      });
    },
    async setJobId(reminderId: string, jobId: string) {
      const stored = await prisma.reminder.updateMany({
        where: { id: reminderId, jobId: null },
        data: { jobId },
      });
      if (stored.count) return jobId;
      const row = await prisma.reminder.findUnique({
        where: { id: reminderId },
      });
      return row?.jobId ?? null;
    },
    async markSent(reminder: Reminder, sentAt: Date, repeatAt: Date | null) {
      return prisma.$transaction(async (tx) => {
        const { id, itemId } = reminder;
        await tx.$queryRaw`SELECT "id" FROM "Item" WHERE "id" = ${itemId} FOR UPDATE`;
        const sent = await tx.reminder.updateMany({
          where: { id, itemId, status: 'pending' },
          data: { status: 'sent', sentAt },
        });
        if (!sent.count || !repeatAt) return null;
        return tx.reminder.create({
          data: { itemId, scheduledFor: repeatAt, kind: 'repeat' },
        });
      });
    },
    async markCancelled(reminderId: string) {
      await prisma.reminder.updateMany({
        where: { id: reminderId, status: 'pending' },
        data: { status: 'cancelled' },
      });
    },
    async markFailed(reminderId: string) {
      await prisma.reminder.updateMany({
        where: { id: reminderId, status: 'pending' },
        data: { status: 'failed' },
      });
    },
  };
}
export type RemindersService = ReturnType<typeof createRemindersService>;
