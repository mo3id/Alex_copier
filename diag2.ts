import { prisma } from "@/lib/prisma";
async function main(){
  try{
    await prisma.$transaction(async (tx)=>{
      const t = await tx.treasury.findUnique({ where: { id: "cmx3b5uc80000008i7p4vez6y2" } });
      console.log("treasury row:", t ? `${t.id} ${t.name} company=${t.companyId}` : "MISSING");
      const r = await tx.customerPayment.create({ data: { customerId: "cmx34m6qu000008jpddsm9vr6", companyId: "company1", treasuryId: "cmx3b5uc80000008i7p4vez6y2", amount: 200, paymentDate: new Date("2026-12-18"), notes: "diag2" } });
      console.log("created", r.id);
      throw new Error("ROLLBACK");
    });
  }catch(e){ const err=e as Error & {code?:string}; console.log("ERROR:", err.message.split("\n").slice(-2).join(" "), "| code:", err.code??"-"); }
  finally{ await prisma.$disconnect(); }
}
main();
