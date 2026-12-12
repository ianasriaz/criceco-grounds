import { z } from 'zod';
import {
  GroundStatus,
  PaymentMethod,
  PaymentPolicyType,
  PitchType,
  RefundStatus,
  SlotOverrideType,
} from './enums';

export const pakistanPhoneSchema = z
  .string()
  .trim()
  .regex(/^(\+92|0)?3\d{2}[-\s]?\d{7}$/, 'Enter a valid Pakistani mobile number (e.g. 0300-1234567)');

export const cnicSchema = z
  .string()
  .trim()
  .regex(/^\d{5}-?\d{7}-?\d$/, 'Enter a valid 13-digit CNIC (e.g. 35202-1234567-1)');

export const paymentAccountSchema = z.object({
  id: z.string().min(1),
  method: z.enum([
    PaymentMethod.JAZZCASH,
    PaymentMethod.EASYPAISA,
    PaymentMethod.RAAST,
    PaymentMethod.BANK_TRANSFER,
  ]),
  accountTitle: z.string().trim().min(2).max(100),
  accountNumber: z.string().trim().min(7).max(40),
  bankName: z.string().trim().max(80).optional(),
  isDefault: z.boolean().default(false),
});

export type OwnerPaymentAccount = z.infer<typeof paymentAccountSchema>;

export const customerSnapshotSchema = z.object({
  name: z.string().trim().min(2).max(100),
  phone: pakistanPhoneSchema,
  email: z.string().trim().email().optional(),
  clubName: z.string().trim().max(100).optional(),
  opponentClubName: z.string().trim().max(100).optional(),
});

export type CustomerSnapshot = z.infer<typeof customerSnapshotSchema>;

export const bookingActorSchema = z.object({
  name: z.string().trim().min(2).max(100),
  role: z.string().trim().min(2).max(60),
  clubName: z.string().trim().max(100).optional(),
});

export type BookingActor = z.infer<typeof bookingActorSchema>;

export const paymentShareSchema = z.object({
  payerRef: z.string().trim().min(1).max(80),
  clubName: z.string().trim().min(1).max(100),
  expectedAdvancePkr: z.number().int().min(0),
  expectedBalancePkr: z.number().int().min(0).optional(),
});

export type BookingPaymentShare = z.infer<typeof paymentShareSchema>;

export const createGroundApplicationSchema = z.object({
  applicantName: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(254),
  phone: pakistanPhoneSchema,
  cnicNumber: cnicSchema,
  groundName: z.string().trim().min(2).max(120),
  cityId: z.number().int().positive(),
  address: z.string().trim().min(5).max(500),
  documentS3Key: z.string().trim().min(3).max(300).optional(),
});

export const createGroundSchema = z.object({
  name: z.string().trim().min(2).max(120),
  cityId: z.number().int().positive(),
  area: z.string().trim().min(2).max(120),
  address: z.string().trim().min(5).max(500),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  pitchType: z.nativeEnum(PitchType),
  boundaryLength: z.string().trim().min(1).max(20).default('65m'),
  outfieldRadius: z.string().trim().min(1).max(20).default('45m'),
  practiceNets: z.number().int().min(0).max(30).default(2),
  amenities: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  defaultHourlyRatePkr: z.number().int().min(500).max(500_000),
  paymentPolicy: z.nativeEnum(PaymentPolicyType).default(PaymentPolicyType.PARTIAL_ADVANCE),
  advancePercent: z.number().int().min(0).max(100).default(30),
});

export const holdSlotSchema = z.object({
  groundId: z.string().uuid(),
  slotDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'slotDate must be YYYY-MM-DD'),
  startTime: z.string().regex(/^\d{2}:\d{2}$/, 'startTime must be HH:mm'),
  endTime: z.string().regex(/^\d{2}:\d{2}$/, 'endTime must be HH:mm'),
  externalRefId: z.string().trim().max(120).optional(),
  customer: customerSnapshotSchema,
  expectedPayersCount: z.number().int().min(1).max(4).optional(),
  paymentShares: z.array(paymentShareSchema).min(1).max(4).optional(),
  actor: bookingActorSchema.optional(),
});

export const submitPaymentProofSchema = z.object({
  paymentMethod: z.nativeEnum(PaymentMethod),
  transactionId: z.string().trim().min(4).max(80).optional(),
  receiptS3Key: z.string().trim().min(3).max(300).optional(),
  claimedAmountPkr: z.number().int().min(0),
  payerRef: z.string().trim().min(1).max(80).optional(),
  payerClubName: z.string().trim().min(1).max(100).optional(),
  actor: bookingActorSchema.optional(),
  notes: z.string().trim().max(300).optional(),
});

export const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(6).max(128),
});

export const completeNewPasswordSchema = z.object({
  email: z.string().trim().email().max(254),
  session: z.string().min(10),
  newPassword: z
    .string()
    .min(10, 'Password must be at least 10 characters')
    .regex(/[A-Z]/, 'Password must include an uppercase letter')
    .regex(/[a-z]/, 'Password must include a lowercase letter')
    .regex(/\d/, 'Password must include a digit')
    .regex(/[^A-Za-z0-9]/, 'Password must include a special character'),
});

export const presignUploadSchema = z.object({
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
  fileName: z.string().trim().min(1).max(160).optional(),
});

export const updateGroundSchema = createGroundSchema.partial().extend({
  status: z.enum([GroundStatus.DRAFT, GroundStatus.ACTIVE]).optional(),
});

export const adminUpdateGroundStatusSchema = z.object({
  status: z.nativeEnum(GroundStatus),
});

export const registerGroundPhotoSchema = z.object({
  s3Key: z.string().trim().min(5).max(300),
  isCover: z.boolean().optional(),
});

export const timeHHmmSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Time must be HH:mm (24-hour format)');

export const slotTemplateItemSchema = z.object({
  dayOfWeek: z.number().int().min(0).max(6),
  startTime: timeHHmmSchema,
  endTime: timeHHmmSchema,
  pricePkr: z.number().int().min(500).max(500_000),
  label: z.string().trim().min(1).max(60),
  isActive: z.boolean().default(true),
});

export const putSlotTemplatesSchema = z.object({
  slots: z.array(slotTemplateItemSchema).max(70),
});

export const createSlotOverrideSchema = z.object({
  slotDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'slotDate must be YYYY-MM-DD'),
  startTime: timeHHmmSchema.optional(),
  endTime: timeHHmmSchema.optional(),
  overrideType: z.nativeEnum(SlotOverrideType),
  overridePricePkr: z.number().int().min(500).max(500_000).optional(),
  reason: z.string().trim().max(240).optional(),
});

export const updatePaymentAccountsSchema = z.object({
  paymentAccounts: z.array(paymentAccountSchema).max(8),
});

export const rejectWithReasonSchema = z.object({
  reason: z.string().trim().min(3).max(400),
  proofId: z.string().uuid().optional(),
});

export const createWalkInBookingSchema = z.object({
  groundId: z.string().uuid(),
  slotDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'slotDate must be YYYY-MM-DD'),
  startTime: timeHHmmSchema,
  endTime: timeHHmmSchema,
  pricePkr: z.number().int().min(500).max(500_000).optional(),
  paidNowPkr: z.number().int().min(0).max(500_000).default(0),
  customer: customerSnapshotSchema,
  notes: z.string().trim().max(300).optional(),
});

export const cancelBookingSchema = z.object({
  reason: z.string().trim().min(3).max(400),
  actor: bookingActorSchema.optional(),
});

export const approveBookingSchema = z.object({
  proofId: z.string().uuid().optional(),
  verifiedAmountPkr: z.number().int().min(0).optional(),
  notes: z.string().trim().max(300).optional(),
});

export const collectBalanceSchema = z.object({
  payerRef: z.string().trim().min(1).max(80).optional(),
  payerClubName: z.string().trim().min(1).max(100).optional(),
  amountPkr: z.number().int().positive().optional(),
  paymentMethod: z.nativeEnum(PaymentMethod).optional(),
  notes: z.string().trim().max(300).optional(),
});

export const updateRefundSchema = z.object({
  status: z.nativeEnum(RefundStatus),
  refundTransactionId: z.string().trim().min(4).max(80).optional(),
  refundReceiptS3Key: z.string().trim().min(3).max(300).optional(),
  notes: z.string().trim().max(300).optional(),
});

export const rotateApiClientSchema = z.object({
  rotateApiKey: z.boolean().default(true),
  rotateWebhookSecret: z.boolean().default(true),
  revokePreviousImmediately: z.boolean().default(false),
});

export const createApiClientSchema = z.object({
  name: z.string().trim().min(2).max(120),
  clientId: z
    .string()
    .trim()
    .min(3)
    .max(60)
    .regex(/^[a-z0-9-]+$/, 'clientId must be lowercase alphanumeric with hyphens'),
  webhookUrl: z.string().trim().url().optional(),
});

export const updateApiClientSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  webhookUrl: z.string().trim().url().nullable().optional(),
  status: z.enum(['active', 'revoked']).optional(),
});

export const updateCommissionStatusSchema = z.object({
  settlementStatus: z.enum(['unbilled', 'invoiced', 'paid', 'voided']),
});

export type HoldSlotInput = z.infer<typeof holdSlotSchema>;
export type SubmitPaymentProofInput = z.infer<typeof submitPaymentProofSchema>;
export type CollectBalanceInput = z.infer<typeof collectBalanceSchema>;
export type UpdateRefundInput = z.infer<typeof updateRefundSchema>;
export type RotateApiClientInput = z.infer<typeof rotateApiClientSchema>;
export type CancelBookingInput = z.infer<typeof cancelBookingSchema>;
export type CreateWalkInBookingInput = z.infer<typeof createWalkInBookingSchema>;
export type CreateApiClientInput = z.infer<typeof createApiClientSchema>;
export type UpdateApiClientInput = z.infer<typeof updateApiClientSchema>;
export type CreateGroundApplicationInput = z.infer<typeof createGroundApplicationSchema>;
export type CreateGroundInput = z.infer<typeof createGroundSchema>;
export type UpdateGroundInput = z.infer<typeof updateGroundSchema>;
export type SlotTemplateInput = z.infer<typeof slotTemplateItemSchema>;
export type CreateSlotOverrideInput = z.infer<typeof createSlotOverrideSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type CompleteNewPasswordInput = z.infer<typeof completeNewPasswordSchema>;
