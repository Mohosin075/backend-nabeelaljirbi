export interface CreateBookingPayload {
  clinicId: string;
  doctorId: string;
  workingSlotId: string;
  consultDate: string | Date;
  quote?: { consultFee: number; patientFee: number; collectionMode: "MODE_A" | "MODE_B" };
  bookedFor?: 'SELF' | 'FAMILY';
  familyMemberName?: string;
  familyMemberRelation?: string;
}

export interface BookingInterface extends CreateBookingPayload {}

export interface ApproveBookingPayload {
  note?: string;
}

export interface RejectBookingPayload {
  reason?: string;
}