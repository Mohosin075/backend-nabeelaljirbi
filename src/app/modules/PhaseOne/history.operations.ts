import { getPrivateFileUrl } from '../uploadFile/file.upload';
import { Prisma, type PrismaClient } from "@prisma/client";
import { bookingCalendar } from "../../../utils/bookingCalendar";
import { bookingDisplayStatus } from "../../../utils/bookingDisplay";
import ApiError from "../../../errors/ApiErrors";
import { bookingFilters, pageOptions } from "./phaseOne.policy";
import { requireAdmin } from "./phaseOne.access";
import { bookingScope } from "./phaseOne.access";
import { historyDateRange, payoutFilters } from "./finance.policy";

export function historyOperations(db: PrismaClient) {
  const complaints = async (actor: any, query: any) => {
    const { page, limit, skip } = pageOptions(query);
    const where = {
      complainantId: actor.id,
      ...(query.status && query.status !== "ALL"
        ? { status: String(query.status) }
        : {}),
    };
    const [data, total] = await Promise.all([
      db.complaint.findMany({
        where,
        take: limit,
        skip,
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        select: {
          id: true,
          complaintNumber: true,
          subject: true,
          description: true,
          bookingId: true,
          status: true,
          resolution: true,
          resolvedAt: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      db.complaint.count({ where }),
    ]);
    return { data, meta: { page, limit, total } };
  };
  const wallet = async (actor: any, query: any) => {
    if (actor.role === "MANAGER")
      throw new ApiError(
        403,
        "Receptionists cannot access financial histories",
      );
    const { page, limit, skip } = pageOptions(query);
    const date = bookingFilters({
      startDate: query.startDate,
      endDate: query.endDate,
    }).consultDate;
    const where: any = {
      userId: actor.id,
      ...(date ? { createdAt: date } : {}),
    };
    const search = String(query.searchTerm || "").trim();
    if (search) {
      const matches = await db.settlement.findMany({
        where: {
          AND: [
            {
              OR: [
                { clinic: { userId: actor.id } },
                { doctor: { userId: actor.id } },
              ],
            },
            { reference: { contains: search, mode: "insensitive" } },
          ],
        },
        select: { id: true },
      });
      where.OR = [
        { id: { contains: search, mode: "insensitive" } },
        { appointmentId: { contains: search } },
        { id: { in: matches.map((s) => `settlement:${s.id}:debit`) } },
      ];
    }
    if (query.type && query.type !== "ALL") {
      if (
        ![
          "RECHARGE",
          "WITHDRAW",
          "REFUND",
          "BOOKING",
          "REFERALL",
          "CANCEL",
          "PENALTY",
        ].includes(query.type)
      )
        throw new ApiError(400, "Invalid wallet history type");
      where.type = query.type;
    }
    const [rows, total] = await Promise.all([
      db.topUp.findMany({
        where,
        take: limit,
        skip,
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      }),
      db.topUp.count({ where }),
    ]);
    const ids = rows.flatMap(
      (row) => row.id.match(/^settlement:(.+):debit$/)?.slice(1) || [],
    );
    const settlements = ids.length
      ? await db.settlement.findMany({
          where: {
            id: { in: ids },
            OR: [
              { clinic: { userId: actor.id } },
              { doctor: { userId: actor.id } },
            ],
          },
          select: {
            id: true,
            settlementNumber: true,
            reference: true,
            receiptUrl: true,
            payoutMethod: true,
          },
        })
      : [];
    const receipts = new Map(await Promise.all(settlements.map(async s => [s.id, {
      ...s, receiptUrl: s.receiptUrl?.startsWith('settlement-receipts/')
        ? await getPrivateFileUrl(s.receiptUrl) : s.receiptUrl,
    }] as const)));
    return {
      data: rows.map((row) => {
        const settlementId = row.id.match(/^settlement:(.+):debit$/)?.[1];
        const receipt = settlementId ? receipts.get(settlementId) : undefined;
        return {
          ...row,
          settlementId: receipt?.id || null,
          settlementNumber: receipt?.settlementNumber || null,
          receiptUrl: receipt?.receiptUrl || null,
          reference: receipt?.reference || null,
          payoutMethod: receipt?.payoutMethod || null,
          direction:
            row.id.endsWith(":debit") || row.amount < 0
              ? "DEBIT"
              : row.id.endsWith(":credit")
                ? "CREDIT"
                : row.type === "WITHDRAW" || row.type === "PENALTY"
                  ? "DEBIT"
                  : row.type === "RECHARGE" || row.type === "REFERALL"
                    ? "CREDIT"
                    : "HISTORICAL_UNSPECIFIED",
        };
      }),
      meta: { page, limit, total },
    };
  };
  const payouts = async (actor: any, query: any) => {
    if (!["ADMIN", "CLINIC", "DOCTOR"].includes(actor.role))
      throw new ApiError(403, "Payout history access denied");
    if (actor.role === "ADMIN")
      requireAdmin(actor, ["SUPER_ADMIN", "FINANCE", "READ_ONLY"]);
    const scope = actor.role === "ADMIN" ? {} : await bookingScope(db, actor);
    const { page, limit, skip } = pageOptions(query);
    const where = { AND: [scope, payoutFilters(query)] };
    const [data, total, counts] = await Promise.all([
      db.settlement.findMany({
        where,
        take: limit,
        skip,
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        include: {
          clinic: {
            select: {
              id: true,
              clinicName: true,
              logo: true,
              contactPhone: true,
              user: {
                select: {
                  id: true,
                  fullName: true,
                  phoneNumber: true,
                  wallet: true,
                },
              },
            },
          },
          doctor: {
            select: {
              id: true,
              user: {
                select: {
                  id: true,
                  fullName: true,
                  phoneNumber: true,
                  wallet: true,
                },
              },
            },
          },
          processedBy: { select: { id: true, fullName: true } },
        },
      }),
      db.settlement.count({ where }),
      actor.role === "ADMIN"
        ? db.settlement.groupBy({
            by: ["status"],
            where: payoutFilters({ ...query, status: "ALL" }),
            _count: { _all: true },
          })
        : Promise.resolve([]),
    ]);
    return {
      data: await Promise.all(data.map(async (row) => ({
        ...row,
        ...(actor.role === "ADMIN" ? {} : { notes: undefined }),
        receiptKey: row.receiptUrl?.startsWith('settlement-receipts/') ? row.receiptUrl : null,
        receiptUrl: row.receiptUrl?.startsWith('settlement-receipts/') ? await getPrivateFileUrl(row.receiptUrl) : row.receiptUrl,
        relatedTransactions: {
          type: "PAYOUT_WITHDRAWAL",
          targetReference: row.reference || row.settlementNumber,
          payoutChannel: row.payoutMethod || "HISTORICAL_UNSPECIFIED",
          status: row.status,
        },
      }))),
      meta: {
        page, limit, total,
        ...(actor.role === "ADMIN" && {
          statusCounts: Object.fromEntries(counts.map((row) => [row.status, row._count._all])),
        }),
      },
    };
  };
  const monitoring = async (actor: any, query: any) => {
    requireAdmin(actor, ["SUPER_ADMIN", "FINANCE", "READ_ONLY"]);
    const where = bookingFilters({
      startDate: query.startDate,
      endDate: query.endDate,
    });
    const from = where.consultDate?.gte || null,
      to = where.consultDate?.lte || null;
    const [groups, wallets, withdrawals, walletCountries, capturedFees] =
      await Promise.all([
        db.bookingAppointment.groupBy({
          by: ["feeCountry", "collectionMode", "status"],
          where,
          _count: { id: true },
          _sum: {
            consultFee: true,
            serviceFeeAmount: true,
            clinicServiceFee: true,
          },
        }),
        db.user.aggregate({ _sum: { wallet: true, frozenWallet: true } }),
        db.settlement.groupBy({
          by: ["status", "payoutCountry"],
          _sum: { amount: true },
          _count: { id: true },
        }),
        db.user.groupBy({
          by: ["country"],
          _sum: { wallet: true, frozenWallet: true },
        }),
        db.$queryRaw<
          Array<{
            country: string;
            model: string;
            patientFee: number;
            clinicFee: number;
            total: number;
          }>
        >(Prisma.sql`
        SELECT COALESCE(b."feeCountry", 'HISTORICAL_UNSPECIFIED') AS country,
               b."collectionMode" AS model,
               SUM(t."patientServiceFee")::double precision AS "patientFee",
               SUM(t."clinicServiceFee")::double precision AS "clinicFee",
               SUM(t."totalAmount")::double precision AS total
        FROM admin_transactions t JOIN booking_appointments b ON b.id = t."appointmentId"
        WHERE (${from}::timestamp IS NULL OR b."consultDate" >= ${from}::timestamp)
          AND (${to}::timestamp IS NULL OR b."consultDate" <= ${to}::timestamp)
        GROUP BY b."feeCountry", b."collectionMode"
        ORDER BY country, model
      `),
      ]);
    return {
      capturedFeesByCountry: capturedFees,
      completedSalesByCountry: groups
        .filter((row) => row.status === "COMPLETE")
        .map((row) => ({
          country: row.feeCountry || "HISTORICAL_UNSPECIFIED",
          model: row.collectionMode,
          count: row._count.id,
          gross: row._sum.consultFee || 0,
        })),
      walletsByCountry: walletCountries.map((g) => ({
        country: g.country,
        wallet: g._sum.wallet || 0,
        frozenWallet: g._sum.frozenWallet || 0,
      })),
      bookingGroups: groups.map((row) => ({
        country: row.feeCountry || "HISTORICAL_UNSPECIFIED",
        model: row.collectionMode,
        status: row.status,
        count: row._count.id,
        consultationFaceValue: row._sum.consultFee || 0,
        patientFeeSnapshot: row._sum.serviceFeeAmount || 0,
        clinicFeeSnapshot: row._sum.clinicServiceFee || 0,
      })),
      totalWalletBalance: wallets._sum.wallet || 0,
      totalFrozenBalance: wallets._sum.frozenWallet || 0,
      withdrawals: withdrawals.map((row) => ({
        country: row.payoutCountry || "HISTORICAL_UNSPECIFIED",
        status: row.status,
        amount: row._sum.amount || 0,
        count: row._count.id,
      })),
      notes:
        "Booking groups are fee snapshots by current status, not a second ledger. Wallet and withdrawal totals are all-time. Historical country is unspecified rather than inferred. Cash consultation face value is not platform revenue.",
    };
  };
  const overview = async (actor: any, query: any = {}) => {
    if (!["DOCTOR", "CLINIC", "MANAGER"].includes(actor.role))
      throw new ApiError(403, "Role dashboard access denied");
    const scope = await bookingScope(db, actor);
    const { clinicDays, todayScope, upcomingScope } = await bookingCalendar(db, scope);
    const period = historyDateRange(query);
    const journalWhere = {
      userId: actor.id,
      ...(period ? { createdAt: period } : {}),
    };
    const sum = async (where: any) =>
      (
        await db.topUp.aggregate({
          where: { ...journalWhere, ...where },
          _sum: { amount: true },
        })
      )._sum.amount || 0;
    const earnings =
      actor.role === "MANAGER"
        ? null
        : await (async () => {
            const [
              bookingCredits,
              referralCredits,
              feeDebits,
              refundDebits,
              paidWithdrawals,
              unclassified,
              consultations,
            ] = await Promise.all([
              sum({ type: "BOOKING", id: { endsWith: ":credit" } }),
              sum({ type: "REFERALL", amount: { gt: 0 } }),
              sum({ type: "BOOKING", id: { endsWith: ":debit" } }),
              sum({ type: "REFUND", id: { endsWith: ":refund:debit" } }),
              sum({ type: "WITHDRAW", amount: { gt: 0 } }),
              db.topUp.count({
                where: {
                  ...journalWhere,
                  type: "BOOKING",
                  NOT: {
                    OR: [
                      { id: { endsWith: ":credit" } },
                      { id: { endsWith: ":debit" } },
                    ],
                  },
                },
              }),
              db.bookingAppointment.groupBy({
                by: ["feeCountry", "collectionMode"],
                where: {
                  AND: [
                    scope,
                    {
                      status: "COMPLETE",
                      ...(period ? { consultDate: period } : {}),
                    },
                  ],
                },
                _sum: { consultFee: true },
                _count: { id: true },
              }),
            ]);
            return {
              bookingCredits,
              referralCredits,
              feeDebits,
              refundDebits,
              paidWithdrawals,
              netRecordedEarnings: Number(
                (
                  bookingCredits +
                  referralCredits -
                  feeDebits -
                  refundDebits
                ).toFixed(2),
              ),
              unclassifiedHistoricalBookings: unclassified,
              completedConsultations: consultations.map((c) => ({
                country: c.feeCountry || "HISTORICAL_UNSPECIFIED",
                model: c.collectionMode,
                gross: c._sum.consultFee || 0,
                count: c._count.id,
              })),
              startDate: query.startDate || null,
              endDate: query.endDate || null,
            };
          })();
    const [counts, todayCount, upcoming, user] = await Promise.all([
      db.bookingAppointment.groupBy({
        by: ["status", "absenceType", "noShowReason", "cancellationReason"],
        where: scope,
        _count: { id: true },
      }),
      db.bookingAppointment.count({
        where: { AND: [scope, todayScope] },
      }),
      db.bookingAppointment.findMany({
        where: {
          AND: [scope, upcomingScope],
          status: { in: ["PENDING", "CONFIRMED", "ARRIVED", "INPROGRESS"] },
        },
        take: 10,
        orderBy: [{ consultDate: "asc" }, { serialNumber: "asc" }],
        select: {
          id: true,
          consultDate: true,
          startTime: true,
          serialNumber: true,
          status: true,
          clinic: { select: { clinicName: true } },
          patient: { select: { user: { select: { fullName: true } } } },
        },
      }),
      actor.role === "MANAGER"
        ? null
        : db.user.findUnique({
            where: { id: actor.id },
            select: { wallet: true, frozenWallet: true, country: true },
          }),
    ]);
    return {
      statusCounts: counts.reduce((all, row) => ({ ...all, [row.status]: (all[row.status] || 0) + row._count.id }), {} as Record<string, number>),
      displayStatusCounts: counts.reduce((all, row) => { const status = bookingDisplayStatus(row); all[status] = (all[status] || 0) + row._count.id; return all; }, {} as Record<string, number>),
      dateBasis: "CLINIC_LOCAL",
      clinicLocalDates: clinicDays.map(({ clinicId, date }) => ({ clinicId, date: date.toISOString().slice(0, 10) })),
      todayCount,
      upcoming,
      ...(user
        ? {
            wallet: user.wallet,
            frozenWallet: user.frozenWallet,
            walletCountry: user.country,
            earnings,
          }
        : {}),
    };
  };
  return { complaints, wallet, payouts, monitoring, overview };
}
