import type { HrDocumentKind, Member } from "./types";

export const HR_KIND_OPTIONS: Array<{ value: HrDocumentKind; label: string }> = [
  { value: "appointment_letter", label: "Appointment Letter" },
  { value: "query", label: "Official Query" },
  { value: "payslip", label: "Monthly Payslip" },
  { value: "confirmation", label: "Confirmation / Promotion Letter" },
  { value: "warning", label: "Warning Letter" },
  { value: "other", label: "General HR Notice" },
];

export interface PrefillContext {
  kind: HrDocumentKind;
  orgName: string;
  currency: string;
  staff: Member;
  departmentName: string;
  branchName: string;
  supervisorName: string;
  payPeriod: string;
  effectiveDate: string;
  responseDeadline: string;
  basicSalary: number;
  allowances: number;
  deductions: number;
}

export function buildPartlyFilledHrTemplate(ctx: PrefillContext): { title: string; body: string } {
  const staffName = ctx.staff.displayName || ctx.staff.email;
  const roleLabel = ctx.staff.role.replaceAll("_", " ");
  const jobTitle = ctx.staff.jobTitle || roleLabel;
  const dept = ctx.departmentName || "Assigned Department";
  const branch = ctx.branchName || "Main Office";
  const today = new Date().toISOString().slice(0, 10);
  const netPay = Math.max(0, ctx.basicSalary + ctx.allowances - ctx.deductions);

  switch (ctx.kind) {
    case "appointment_letter":
      return {
        title: `Appointment Letter — ${staffName}`,
        body: [
          `${ctx.orgName}`,
          `Date: ${today}`,
          ``,
          `To: ${staffName} (${ctx.staff.email})`,
          `Subject: LETTER OF APPOINTMENT — ${jobTitle.toUpperCase()}`,
          ``,
          `Dear ${staffName},`,
          ``,
          `Following your engagement with ${ctx.orgName}, we are pleased to confirm your appointment as ${jobTitle} (${roleLabel}) in the ${dept} department at ${branch}.`,
          ``,
          `1. Commencement Date: ${ctx.effectiveDate || "[Enter start date]"}`,
          `2. Reporting Line: You will report to ${ctx.supervisorName || "[Supervisor Name]"}.`,
          `3. Compensation: ${ctx.currency} [Enter monthly/annual gross salary], payable monthly into your registered bank account.`,
          `4. Probation & Work Schedule: [Enter probation duration, e.g., 3 months, and working hours].`,
          `5. Key Responsibilities: [Summarise core responsibilities or attach signed terms].`,
          ``,
          `Please review this appointment letter and acknowledge receipt in ORFFICE.`,
          ``,
          `Sincerely,`,
          `${ctx.supervisorName || "Management / HR"}`,
          `${ctx.orgName}`,
        ].join("\n"),
      };

    case "query":
      return {
        title: `Official Query — ${staffName}`,
        body: [
          `${ctx.orgName}`,
          `Date: ${today}`,
          ``,
          `To: ${staffName} (${ctx.staff.email})`,
          `Role / Department: ${jobTitle} · ${dept}`,
          `From: ${ctx.supervisorName || "Supervisor / Management"}`,
          `Subject: OFFICIAL QUERY — [ENTER BRIEF SUBJECT]`,
          ``,
          `Dear ${staffName},`,
          ``,
          `This is a formal query regarding [describe incident, missed deadline, attendance issue, or policy breach] observed on [enter incident date].`,
          ``,
          `Details:`,
          `[Fill in clear, factual details and expected standard of conduct or delivery].`,
          ``,
          `You are requested to submit a written explanation through ORFFICE on or before ${ctx.responseDeadline || "[enter response deadline]"}.`,
          ``,
          `Issued by,`,
          `${ctx.supervisorName || "Supervisor"}`,
          `${ctx.orgName}`,
        ].join("\n"),
      };

    case "payslip":
      return {
        title: `Payslip (${ctx.payPeriod}) — ${staffName}`,
        body: [
          `${ctx.orgName} — OFFICIAL PAYSLIP`,
          `Pay Period: ${ctx.payPeriod}`,
          `Issue Date: ${today}`,
          ``,
          `Employee: ${staffName} (${ctx.staff.email})`,
          `Job Title: ${jobTitle}`,
          `Department: ${dept} | Branch: ${branch}`,
          `Bank Account: ${ctx.staff.bankNameSummary || "Not uploaded yet"}`,
          ``,
          `Earnings & Deductions (${ctx.currency}):`,
          `- Basic Salary: ${ctx.currency} ${ctx.basicSalary.toLocaleString()}`,
          `- Allowances / Bonus: ${ctx.currency} ${ctx.allowances.toLocaleString()}`,
          `- Deductions / Tax / Pension: ${ctx.currency} ${ctx.deductions.toLocaleString()}`,
          `- Net Pay: ${ctx.currency} ${netPay.toLocaleString()}`,
          ``,
          `Notes: [Add bonus breakdown, tax notes, or reimbursement remarks if applicable].`,
        ].join("\n"),
      };

    case "confirmation":
      return {
        title: `Confirmation / Promotion Letter — ${staffName}`,
        body: [
          `${ctx.orgName}`,
          `Date: ${today}`,
          ``,
          `To: ${staffName} (${ctx.staff.email})`,
          `Subject: CONFIRMATION OF APPOINTMENT / ROLE UPDATE`,
          ``,
          `Dear ${staffName},`,
          ``,
          `Further to your performance review in the ${dept} department (${branch}), management is pleased to inform you of your [confirmation / promotion] as ${jobTitle}, effective ${ctx.effectiveDate || "[enter effective date]"}.`,
          ``,
          `Updated Terms / Compensation:`,
          `[Enter updated terms, allowance adjustments, or KPIs].`,
          ``,
          `Congratulations on your contribution to ${ctx.orgName}.`,
        ].join("\n"),
      };

    case "warning":
      return {
        title: `Warning Letter — ${staffName}`,
        body: [
          `${ctx.orgName}`,
          `Date: ${today}`,
          ``,
          `To: ${staffName} (${ctx.staff.email})`,
          `Role / Department: ${jobTitle} · ${dept}`,
          `Subject: FORMAL WARNING — [ENTER REASON]`,
          ``,
          `Dear ${staffName},`,
          ``,
          `Following previous discussions regarding [state issue], this serves as a formal written warning.`,
          ``,
          `Corrective Action Required:`,
          `[Specify corrective steps and review timeline ending ${ctx.responseDeadline || "[review date]"}].`,
          ``,
          `Please acknowledge receipt below.`,
        ].join("\n"),
      };

    default:
      return {
        title: `HR Notice — ${staffName}`,
        body: [
          `${ctx.orgName}`,
          `Date: ${today}`,
          `To: ${staffName} (${jobTitle}, ${dept})`,
          ``,
          `[Enter HR memo or notice details here].`,
        ].join("\n"),
      };
  }
}
