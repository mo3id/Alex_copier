-- رقم القيد فريد داخل الشركة: كان التسلسل هو الضامن الوحيد.
CREATE UNIQUE INDEX "JournalEntry_companyId_entryNumber_key" ON "JournalEntry"("companyId", "entryNumber");
