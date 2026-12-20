import type { FeeCategory } from "@/lib/types";

export interface PresetFeeOption {
  name: string;
  category: FeeCategory;
  label: string;
  group: "Standard" | "Others";
  allowExternal?: boolean;
  /**
   * streams: only for classes whose Arts and Science textbooks cost differently (SS 1).
   * noStreams: only for every other class. legacy: older receipts only, not offered for new lines.
   */
  show?: "streams" | "noStreams" | "legacy";
}

export const STANDARD_FEE_OPTIONS: PresetFeeOption[] = [
  // Standard Academic & School Fees
  { name: "Tuition / School Fees", category: "Tuition", label: "Tuition / School Fees", group: "Standard" },
  { name: "Notebook", category: "Books", label: "Notebook", group: "Standard" },
  { name: "Textbooks", category: "Books", label: "Textbooks", group: "Standard", show: "noStreams" },
  { name: "Textbooks (Arts)", category: "Books", label: "Textbooks (Arts)", group: "Standard", show: "streams" },
  { name: "Textbooks (Science)", category: "Books", label: "Textbooks (Science)", group: "Standard", show: "streams" },
  { name: "Uniform (Male)", category: "Uniform", label: "Uniform (Male)", group: "Standard" },
  { name: "Uniform (Female)", category: "Uniform", label: "Uniform (Female)", group: "Standard" },
  { name: "School Uniform", category: "Uniform", label: "School Uniform (older receipts)", group: "Standard", show: "legacy" },
  { name: "Sport Wears", category: "PTA", label: "Sport Wears", group: "Standard" },
  { name: "WAEC SSCE", category: "Other", label: "WAEC SSCE", group: "Standard" },
  { name: "NECO SSCE", category: "Other", label: "NECO SSCE", group: "Standard" },
  { name: "BABECE", category: "Other", label: "BABECE", group: "Standard" },
  { name: "BECE", category: "Other", label: "BECE", group: "Standard" },
];

export const OTHER_FEE_OPTIONS: PresetFeeOption[] = [
  // Others (Miscellaneous & External Revenues)
  { name: "Badge fee", category: "Other", label: "Badge fee", group: "Others" },
  { name: "Certificate and testimonials", category: "Other", label: "Certificate and testimonials", group: "Others", allowExternal: true },
  { name: "Admission form fees", category: "Other", label: "Admission form fees", group: "Others", allowExternal: true },
  { name: "Examination fees", category: "Other", label: "Examination fees", group: "Others" },
  { name: "Transport / Bus Service", category: "Transport", label: "Transport / Bus Service", group: "Others" },
  { name: "Laboratory & Practical Fees", category: "Development", label: "Laboratory & Practical Fees", group: "Others" },
  { name: "Excursion & Field Trip", category: "Excursion", label: "Excursion & Field Trip", group: "Others" },
  { name: "Sale of scrapped assets", category: "Other", label: "Sale of scrapped assets", group: "Others", allowExternal: true },
  { name: "Hall rent", category: "Other", label: "Hall rent", group: "Others", allowExternal: true },
  { name: "Jamb center fees", category: "Other", label: "Jamb center fees", group: "Others", allowExternal: true },
  { name: "Alfurqan clinic fees", category: "Other", label: "Alfurqan clinic fees", group: "Others", allowExternal: true },
  { name: "AHIS", category: "Other", label: "AHIS", group: "Others" },
  { name: "Previous Term Debt", category: "Other", label: "Debt (Previous Term)", group: "Others" },
  { name: "CUSTOM", category: "Other", label: "Custom / Other Fee (Specify below)", group: "Others", allowExternal: true },
];

export const PRESET_FEE_OPTIONS: PresetFeeOption[] = [
  ...STANDARD_FEE_OPTIONS,
  ...OTHER_FEE_OPTIONS,
];

/**
 * Standard fees to offer in a dropdown. `streams` is true for a class with different Arts and Science
 * textbook prices, false otherwise, and null when the class is not known (all textbook options show).
 * The line's current fee always stays listed, so older receipts keep their name when edited.
 */
export function visibleStandardOptions(streams: boolean | null, currentName?: string): PresetFeeOption[] {
  return STANDARD_FEE_OPTIONS.filter((option) => {
    if (option.name === currentName) return true;
    if (option.show === "legacy") return false;
    if (option.show === "streams") return streams !== false;
    if (option.show === "noStreams") return streams !== true;
    return true;
  });
}
