const express = require('express');
const { body, validationResult } = require('express-validator');
const { protect } = require('../../middleware/auth');
const AccountingEntry = require('../../models/AccountingEntry');
const Branch = require('../../models/Branch');
const audit = require('../../utils/auditHelper');
const LedgerAccount = require('../../models/LedgerAccount');
const JournalEntry = require('../../models/JournalEntry');
const Receipt = require('../../models/Receipt');
const ledgerService = require('../../services/ledgerService');
const FiscalPeriod = require('../../models/FiscalPeriod');
const AccountingConfig = require('../../models/AccountingConfig');
const BankAccount = require('../../models/BankAccount');
const BankReconciliation = require('../../models/BankReconciliation');
const SubledgerEntry = require('../../models/SubledgerEntry');
const Customer = require('../../models/Customer');
const ExchangeRate = require('../../models/ExchangeRate');
const subledgerService = require('../../services/subledgerService');
const CurrencyRevaluation = require('../../models/CurrencyRevaluation');

const router = express.Router();
router.use(protect);
const LOAN_TYPES = ['loan_received', 'loan_repayment', 'loan_issued', 'loan_recovered'];
const NON_LOAN_TYPES = ['income', 'expense', 'credit_sale', 'credit_payment'];

router.get('/ledger/periods', async (req,res,next)=>{try{if(!hasPermission(req.user,'accounting.view'))return deny(res);const periods=await FiscalPeriod.find({company:req.user.company}).sort({startDate:-1}).limit(100).lean();res.json({success:true,periods});}catch(e){next(e);}});
router.post('/ledger/periods', async (req,res,next)=>{try{if(req.user.role!=='employer')return deny(res);const name=String(req.body.name||'').trim();const startDate=new Date(req.body.startDate);const endDate=new Date(req.body.endDate);if(name.length<2||Number.isNaN(startDate.getTime())||Number.isNaN(endDate.getTime())||endDate<startDate)return res.status(400).json({success:false,error:'Enter a name and valid date range'});const overlap=await FiscalPeriod.exists({company:req.user.company,startDate:{$lte:endDate},endDate:{$gte:startDate}});if(overlap)return res.status(409).json({success:false,error:'Fiscal periods cannot overlap'});const period=await FiscalPeriod.create({company:req.user.company,name,startDate,endDate});await audit.log(req,{action:'ACCOUNTING_PERIOD_CREATED',entityType:'FiscalPeriod',entityId:period._id,entityName:name});res.status(201).json({success:true,period});}catch(e){if(e.code===11000)return res.status(409).json({success:false,error:'Fiscal period already exists'});next(e);}});
router.put('/ledger/periods/:id/close', async (req,res,next)=>{try{if(req.user.role!=='employer')return deny(res);const reason=String(req.body.reason||'').trim();if(reason.length<5)return res.status(400).json({success:false,error:'Enter a close reason'});const result=await ledgerService.closeFiscalPeriod({company:req.user.company,periodId:req.params.id,closedBy:req.user._id,reason});await audit.log(req,{action:'ACCOUNTING_PERIOD_CLOSED',entityType:'FiscalPeriod',entityId:result.period._id,entityName:result.period.name,changes:{after:{reason,closingSummary:result.period.closingSummary,retainedEarningsJournal:result.period.retainedEarningsJournal}}});res.json({success:true,period:result.period,closingJournal:result.closingJournal});}catch(e){if(e.status)return res.status(e.status).json({success:false,error:e.message});next(e);}});

router.get('/configuration', async (req,res,next)=>{try{if(!hasPermission(req.user,'accounting.view'))return deny(res);const config=await AccountingConfig.findOne({company:req.user.company}).lean();res.json({success:true,config:config||{baseCurrency:'XAF',reportingCurrencies:['XAF'],taxRates:[],fiscalYearStartMonth:1,retainedEarningsAccountCode:'3900'}});}catch(e){next(e);}});
router.put('/configuration', async (req,res,next)=>{try{if(req.user.role!=='employer')return deny(res);const allowedCurrencies=['XAF','XOF','USD','EUR','GBP'];const baseCurrency=String(req.body.baseCurrency||'XAF').toUpperCase();const reportingCurrencies=[...new Set((req.body.reportingCurrencies||[baseCurrency]).map(value=>String(value).toUpperCase()))];if(!allowedCurrencies.includes(baseCurrency)||reportingCurrencies.some(value=>!allowedCurrencies.includes(value)))return res.status(400).json({success:false,error:'Unsupported accounting currency'});const taxRates=Array.isArray(req.body.taxRates)?req.body.taxRates.map(rate=>({code:String(rate.code||'').trim().toUpperCase(),name:String(rate.name||'').trim(),rate:Number(rate.rate),accountCode:String(rate.accountCode||'2100').trim().toUpperCase(),inclusive:!!rate.inclusive,isActive:rate.isActive!==false})):[];if(taxRates.some(rate=>!rate.code||!rate.name||!Number.isFinite(rate.rate)||rate.rate<0||rate.rate>100))return res.status(400).json({success:false,error:'Tax rates must have a code, name, and rate from 0 to 100'});const config=await AccountingConfig.findOneAndUpdate({company:req.user.company},{$set:{baseCurrency,reportingCurrencies,taxRegistrationNumber:String(req.body.taxRegistrationNumber||'').trim(),taxRates,fiscalYearStartMonth:Math.min(12,Math.max(1,Number(req.body.fiscalYearStartMonth||1))),retainedEarningsAccountCode:String(req.body.retainedEarningsAccountCode||'3900').trim().toUpperCase(),updatedBy:req.user._id}},{upsert:true,new:true,setDefaultsOnInsert:true});await audit.log(req,{action:'ACCOUNTING_CONFIGURATION_UPDATED',entityType:'AccountingConfig',entityId:config._id,entityName:'Accounting configuration'});res.json({success:true,config});}catch(e){next(e);}});

router.get('/exchange-rates', async (req,res,next)=>{try{if(!hasPermission(req.user,'accounting.view'))return deny(res);const rates=await ExchangeRate.find({company:req.user.company}).sort({date:-1}).limit(500).lean();res.json({success:true,rates});}catch(e){next(e);}});
router.post('/exchange-rates', async (req,res,next)=>{try{if(req.user.role!=='employer'&&!hasPermission(req.user,'accounting.create'))return deny(res);const date=new Date(req.body.date);const fromCurrency=String(req.body.fromCurrency||'').toUpperCase();const toCurrency=String(req.body.toCurrency||'').toUpperCase();const rate=Number(req.body.rate);if(Number.isNaN(date.getTime())||!fromCurrency||!toCurrency||fromCurrency===toCurrency||!Number.isFinite(rate)||rate<=0)return res.status(400).json({success:false,error:'Valid distinct currencies, date, and positive rate are required'});const row=await ExchangeRate.findOneAndUpdate({company:req.user.company,date,fromCurrency,toCurrency},{$set:{rate,source:'manual',createdBy:req.user._id}},{upsert:true,new:true,setDefaultsOnInsert:true});res.status(201).json({success:true,rate:row});}catch(e){if(e.code===11000)return res.status(409).json({success:false,error:'Exchange rate already exists for this date and currency pair'});next(e);}});

router.get('/subledger/:partyType', async (req,res,next)=>{try{if(!['customer','supplier'].includes(req.params.partyType)||!hasPermission(req.user,'accounting.view'))return deny(res);const filter={company:req.user.company,partyType:req.params.partyType};if(req.user.role!=='employer')filter.branch=req.user.branch;if(req.query.partyId&&req.params.partyType==='customer')filter.customer=req.query.partyId;const entries=await SubledgerEntry.find(filter).populate('customer','name phone').sort({date:-1,createdAt:-1}).limit(1000).lean();const balance=entries.reduce((sum,row)=>sum+row.debit-row.credit,0);res.json({success:true,entries,balance:subledgerService.cents(balance)});}catch(e){next(e);}});
router.get('/aging/:partyType', async (req,res,next)=>{try{if(!['customer','supplier'].includes(req.params.partyType)||!hasPermission(req.user,'accounting.view'))return deny(res);const asOf=new Date(req.query.asOf||new Date());if(Number.isNaN(asOf.getTime()))return res.status(400).json({success:false,error:'Invalid aging date'});const rows=await subledgerService.getAging({company:req.user.company,partyType:req.params.partyType,branch:req.user.role==='employer'?null:req.user.branch,asOf});res.json({success:true,asOf,rows,totals:rows.reduce((out,row)=>{for(const key of ['current','1_30','31_60','61_90','90_plus','balance'])out[key]=subledgerService.cents((out[key]||0)+row[key]);return out;},{})});}catch(e){next(e);}});
router.post('/subledger/revaluation-preview', async (req,res,next)=>{try{if(req.user.role!=='employer'&&!hasPermission(req.user,'accounting.approve'))return deny(res);const currency=String(req.body.currency||'').toUpperCase();const closingRate=Number(req.body.closingRate);if(!currency||!Number.isFinite(closingRate)||closingRate<=0)return res.status(400).json({success:false,error:'Currency and positive closing rate are required'});const rows=await SubledgerEntry.aggregate([{ $match:{company:req.user.company,currency, ...(req.user.role==='employer'?{}:{branch:req.user.branch})} },{ $group:{_id:{partyType:'$partyType',customer:'$customer',supplier:'$supplierReference'},debit:{$sum:{$cond:[{$gt:['$debit',0]},'$originalAmount',0]}},credit:{$sum:{$cond:[{$gt:['$credit',0]},'$originalAmount',0]}},baseDebit:{$sum:'$debit'},baseCredit:{$sum:'$credit'}} }]);const preview=subledgerService.calculateRevaluation(rows.map(row=>({partyKey:JSON.stringify(row._id),partyName:JSON.stringify(row._id),currency,debit:row.debit,credit:row.credit,baseBalance:row.baseDebit-row.baseCredit})),closingRate);res.json({success:true,currency,closingRate,preview,totalAdjustment:subledgerService.cents(preview.reduce((sum,row)=>sum+row.adjustment,0)),note:'Preview only. Review and post approved exchange-gain/loss journals before closing the period.'});}catch(e){if(e.status)return res.status(e.status).json({success:false,error:e.message});next(e);}});
router.post('/subledger/revaluation', async (req,res,next)=>{try{if(req.user.role!=='employer'&&!hasPermission(req.user,'accounting.approve'))return deny(res);const currency=String(req.body.currency||'').toUpperCase();const closingRate=Number(req.body.closingRate);const effectiveDate=new Date(req.body.effectiveDate||new Date());const branchId=req.user.role==='employer'?req.body.branchId:req.user.branch;if(!currency||!Number.isFinite(closingRate)||closingRate<=0||Number.isNaN(effectiveDate.getTime()))return res.status(400).json({success:false,error:'Currency, positive closing rate, and valid effective date are required'});const branch=await Branch.findOne({_id:branchId,company:req.user.company,isActive:true});if(!branch)return res.status(400).json({success:false,error:'Active branch is required'});if(await CurrencyRevaluation.exists({company:req.user.company,currency,effectiveDate}))return res.status(409).json({success:false,error:'This currency has already been revalued for that date'});const rows=await SubledgerEntry.aggregate([{ $match:{company:req.user.company,currency, ...(req.user.role==='employer'?{}:{branch:req.user.branch})} },{ $group:{_id:'$partyType',debit:{$sum:{$cond:[{$gt:['$debit',0]},'$originalAmount',0]}},credit:{$sum:{$cond:[{$gt:['$credit',0]},'$originalAmount',0]}},baseDebit:{$sum:'$debit'},baseCredit:{$sum:'$credit'}} }]);const preview=subledgerService.calculateRevaluation(rows.map(row=>({partyKey:String(row._id),partyName:String(row._id),currency,debit:row.debit,credit:row.credit,baseBalance:row.baseDebit-row.baseCredit})),closingRate);if(!preview.length)return res.status(400).json({success:false,error:'No unrealised foreign-currency adjustment is required'});const lines=[];for(const row of preview){const liability=row.partyKey==='supplier';if((!liability&&row.adjustment>0)||(liability&&row.adjustment<0)){lines.push({accountCode:liability?'5200':'1100',debit:Math.abs(row.adjustment),credit:0,description:`${currency} revaluation ${row.partyKey}`});lines.push({accountCode:liability?'2200':'5200',debit:0,credit:Math.abs(row.adjustment),description:`${currency} revaluation ${row.partyKey}`});}else{lines.push({accountCode:liability?'2200':'5200',debit:Math.abs(row.adjustment),credit:0,description:`${currency} revaluation ${row.partyKey}`});lines.push({accountCode:liability?'5200':'1100',debit:0,credit:Math.abs(row.adjustment),description:`${currency} revaluation ${row.partyKey}`});}}const entry=await ledgerService.createJournalEntry({company:req.user.company,branch:branch._id,entryDate:effectiveDate,memo:`${currency} foreign-currency revaluation`,reference:`FX-${currency}-${effectiveDate.toISOString().slice(0,10)}`,lines,createdBy:req.user._id,source:'manual',approvedBy:req.user._id});const record=await CurrencyRevaluation.create({company:req.user.company,branch:branch._id,currency,closingRate,effectiveDate,journalEntry:entry._id,totalAdjustment:subledgerService.cents(preview.reduce((sum,row)=>sum+row.adjustment,0)),createdBy:req.user._id});await audit.log(req,{action:'ACCOUNTING_CURRENCY_REVALUED',entityType:'CurrencyRevaluation',entityId:record._id,entityName:`${currency} revaluation`,changes:{after:{closingRate,totalAdjustment:record.totalAdjustment,journalEntry:entry._id}}});res.status(201).json({success:true,revaluation:record,journalEntry:entry});}catch(e){if(e.status||e.name==='ValidationError')return res.status(e.status||400).json({success:false,error:e.message});if(e.code===11000)return res.status(409).json({success:false,error:'This currency has already been revalued for that date'});next(e);}});
router.post('/subledger', async (req,res,next)=>{try{if(req.user.role!=='employer'&&!hasPermission(req.user,'accounting.create'))return deny(res);const partyType=String(req.body.partyType||'');if(!['customer','supplier'].includes(partyType))return res.status(400).json({success:false,error:'Party type must be customer or supplier'});const branch=await Branch.findOne({_id:req.user.role==='employer'?req.body.branchId:req.user.branch,company:req.user.company,isActive:true});if(!branch)return res.status(400).json({success:false,error:'Active branch is required'});let customer=null;if(partyType==='customer'){customer=await Customer.findOne({_id:req.body.customerId,company:req.user.company,isActive:true});if(!customer)return res.status(400).json({success:false,error:'Customer is not in this company'});}const config=await AccountingConfig.findOne({company:req.user.company}).lean();const currency=String(req.body.currency||config?.baseCurrency||'XAF').toUpperCase();const date=new Date(req.body.date||new Date());const dueDate=req.body.dueDate?new Date(req.body.dueDate):null;const originalAmount=Number(req.body.amount);let exchangeRate=Number(req.body.exchangeRate);if(!Number.isFinite(exchangeRate))exchangeRate=await subledgerService.getRate({company:req.user.company,date,fromCurrency:currency,toCurrency:config?.baseCurrency||'XAF'});if(!Number.isFinite(originalAmount)||originalAmount<=0||Number.isNaN(date.getTime())||exchangeRate<=0||((req.body.debit?1:0)+(req.body.credit?1:0)!==1))return res.status(400).json({success:false,error:'Valid amount, date, exchange rate, and exactly one debit or credit are required'});const entry=await subledgerService.createEntry({company:req.user.company,branch:branch._id,partyType,customer:customer?customer._id:null,supplierName:String(req.body.supplierName||'').trim(),supplierReference:String(req.body.supplierReference||'').trim(),date,dueDate,description:String(req.body.description||'').trim(),reference:String(req.body.reference||'').trim(),sourceType:req.body.sourceType||'manual',sourceId:req.body.sourceId||null,currency,exchangeRate,originalAmount,debit:!!req.body.debit,credit:!!req.body.credit,createdBy:req.user._id});res.status(201).json({success:true,entry});}catch(e){if(e.status||e.name==='ValidationError')return res.status(e.status||400).json({success:false,error:e.message});if(e.code===11000)return res.status(409).json({success:false,error:'This source transaction already has a subledger entry'});next(e);}});

router.get('/bank-accounts', async (req,res,next)=>{try{if(!hasPermission(req.user,'accounting.view'))return deny(res);const filter={company:req.user.company,isActive:true};if(req.user.role!=='employer')filter.branch=req.user.branch;const accounts=await BankAccount.find(filter).populate('branch','name').sort({name:1}).lean();res.json({success:true,accounts});}catch(e){next(e);}});
router.post('/bank-accounts', async (req,res,next)=>{try{if(req.user.role!=='employer')return deny(res);const {name,bankName='',accountNumberMasked='',branchId,currency='XAF',openingBalance=0}=req.body;const normalizedCurrency=String(currency).toUpperCase();if(!String(name||'').trim()||!branchId||!['XAF','XOF','USD','EUR','GBP'].includes(normalizedCurrency)||!Number.isFinite(Number(openingBalance)))return res.status(400).json({success:false,error:'Bank name, branch, supported currency, and valid opening balance are required'});await ledgerService.ensureDefaultAccounts(req.user.company);const account=await LedgerAccount.findOne({company:req.user.company,code:'1010',isActive:true});const branch=await Branch.findOne({_id:branchId,company:req.user.company,isActive:true});if(!branch)return res.status(400).json({success:false,error:'Branch is not in this company'});const created=await BankAccount.create({company:req.user.company,branch:branch._id,name:String(name).trim(),bankName:String(bankName).trim(),accountNumberMasked:String(accountNumberMasked).trim(),ledgerAccount:account._id,ledgerAccountCode:account.code,currency:normalizedCurrency,openingBalance:Number(openingBalance),createdBy:req.user._id});res.status(201).json({success:true,account:created});}catch(e){if(e.code===11000)return res.status(409).json({success:false,error:'A bank account with this name already exists'});next(e);}});
router.get('/bank-reconciliations', async (req,res,next)=>{try{if(!hasPermission(req.user,'accounting.view'))return deny(res);const rows=await BankReconciliation.find({company:req.user.company}).populate('bankAccount','name bankName currency').sort({statementEnd:-1}).limit(100).lean();res.json({success:true,reconciliations:rows});}catch(e){next(e);}});
router.post('/bank-reconciliations/import', async (req,res,next)=>{try{if(req.user.role!=='employer'&&!hasPermission(req.user,'accounting.approve'))return deny(res);const account=await BankAccount.findOne({_id:req.body.bankAccountId,company:req.user.company,isActive:true});if(!account)return res.status(404).json({success:false,error:'Bank account not found'});const text=String(req.body.csvText||'').trim();if(!text)return res.status(400).json({success:false,error:'CSV text is required'});const lines=text.split(/\r?\n/).filter(Boolean);const parse=row=>{const values=[];let value='',quoted=false;for(const char of row){if(char==='"')quoted=!quoted;else if(char===','&&!quoted){values.push(value.trim());value='';}else value+=char;}values.push(value.trim());return values.map(item=>item.replace(/^"|"$/g,''));};const headers=parse(lines.shift()).map(value=>value.toLowerCase());const indexOf=(names)=>names.map(name=>headers.indexOf(name)).find(index=>index>=0);const dateIndex=indexOf(['date','transaction date']);const amountIndex=indexOf(['amount','value']);const descriptionIndex=indexOf(['description','memo','details']);const referenceIndex=indexOf(['reference','ref','transaction id']);if(dateIndex===undefined||amountIndex===undefined)return res.status(400).json({success:false,error:'CSV needs date and amount columns'});const statementLines=lines.map(row=>{const values=parse(row);const date=new Date(values[dateIndex]);const amount=Number(String(values[amountIndex]).replace(/[^0-9.-]/g,''));return {date,amount,description:values[descriptionIndex]||'',reference:referenceIndex===undefined?'':values[referenceIndex]||''};}).filter(row=>!Number.isNaN(row.date.getTime())&&Number.isFinite(row.amount));const matched=[];for(const line of statementLines){const candidates=await JournalEntry.find({company:req.user.company,status:'posted','lines.account':account.ledgerAccount,entryDate:{$gte:new Date(line.date.getTime()-86400000),$lte:new Date(line.date.getTime()+86400000)}}).select('_id entryDate lines reference memo').limit(20).lean();const match=candidates.find(entry=>Math.abs(entry.lines.filter(item=>String(item.account)===String(account.ledgerAccount)).reduce((sum,item)=>sum+item.debit-item.credit,0)-line.amount)<0.01&&(!line.reference||entry.reference===line.reference));if(match){line.matchedJournalEntry=match._id;matched.push(String(match._id));}}res.json({success:true,bankAccount:account.name,lines:statementLines,matchedJournalEntryIds:[...new Set(matched)],unmatchedLines:statementLines.filter(line=>!line.matchedJournalEntry)});}catch(e){next(e);}});
router.post('/bank-reconciliations', async (req,res,next)=>{try{if(req.user.role!=='employer'&&!hasPermission(req.user,'accounting.approve'))return deny(res);const start=new Date(req.body.statementStart);const end=new Date(req.body.statementEnd);const openingBalance=Number(req.body.openingBalance);const closingBalance=Number(req.body.closingBalance);if(Number.isNaN(start.getTime())||Number.isNaN(end.getTime())||end<start||!Number.isFinite(openingBalance)||!Number.isFinite(closingBalance))return res.status(400).json({success:false,error:'Valid statement dates and balances are required'});end.setUTCHours(23,59,59,999);const reconciliation=await ledgerService.reconcileBankStatement({company:req.user.company,bankAccountId:req.body.bankAccountId,statementStart:start,statementEnd:end,openingBalance,closingBalance,journalEntryIds:Array.isArray(req.body.journalEntryIds)?req.body.journalEntryIds:[],notes:String(req.body.notes||'').trim(),userId:req.user._id});await audit.log(req,{action:'BANK_RECONCILIATION_UPDATED',entityType:'BankReconciliation',entityId:reconciliation._id,entityName:'Bank statement reconciliation',changes:{after:{status:reconciliation.status,difference:reconciliation.difference}}});res.status(201).json({success:true,reconciliation});}catch(e){if(e.status)return res.status(e.status).json({success:false,error:e.message});next(e);}});

function canViewCompanyLoans(user) {
    return user.role === 'employer' || (user.delegatedPermissions || []).some(p => p.key === 'accounting.loans_view' && p.enabled);
}

function hasPermission(user, key) {
    if (user.role === 'employer') return true;
    const delegated = (user.delegatedPermissions || []).some(p => p.key === key && p.enabled);
    if (delegated) return true;
    // Company loan access must always be explicitly granted by an employer.
    if (key === 'accounting.loans_view') return false;
    // Cashiers have a deliberately narrow, branch-only accounting view.
    if (user.activeRoles?.includes('cashier')) return ['accounting.view', 'accounting.create'].includes(key);
    return key.startsWith('accounting.') && user.activeRoles?.includes('accounting');
}
function deny(res) { return res.status(403).json({ success: false, error: 'Employer permission required for this accounting action' }); }

async function accountingScope(req, res) {
    const query = { company: req.user.company, status: 'posted' };
    const allCompanyView = req.user.role === 'employer' || (req.user.delegatedPermissions || []).some(p => p.key === 'accounting.company_view' && p.enabled);
    const loansVisible = canViewCompanyLoans(req.user);
    if (!allCompanyView && loansVisible) query.$or = [{ branch: req.user.branch }, { 'lines.accountCode': { $in: ['1200', '2000'] } }];
    else if (!allCompanyView) query.branch = req.user.branch;
    else if (req.branch) query.branch = req.branch;
    else if (req.query.branchId) {
        const branch = await Branch.findOne({ _id: req.query.branchId, company: req.user.company, isActive: true }).select('_id');
        if (!branch) { res.status(400).json({ success: false, error: 'Branch is not in this company' }); return null; }
        query.branch = branch._id;
    }
    if (!loansVisible) query['lines.accountCode'] = { $nin: ['1200', '2000'] };
    if (req.query.startDate || req.query.endDate) {
        query.entryDate = {};
        if (req.query.startDate) query.entryDate.$gte = new Date(req.query.startDate);
        if (req.query.endDate) query.entryDate.$lte = new Date(`${req.query.endDate}T23:59:59.999Z`);
    }
    return query;
}

router.get('/ledger/accounts', async (req, res, next) => {
    try {
        if (!hasPermission(req.user, 'accounting.view')) return deny(res);
        if (req.user.activeRoles?.includes('cashier') && !req.user.activeRoles?.includes('accounting')) return res.status(403).json({ success: false, error: 'Chart of accounts is not available to cashier accounts' });
        const accounts = await ledgerService.ensureDefaultAccounts(req.user.company);
        const visible = canViewCompanyLoans(req.user) ? accounts : accounts.filter(a => !['1200', '2000'].includes(a.code));
        res.json({ success: true, accounts: visible });
    } catch (err) { next(err); }
});

router.get('/ledger/journals', async (req, res, next) => {
    try {
        if (!hasPermission(req.user, 'accounting.view')) return deny(res);
        if (req.user.activeRoles?.includes('cashier') && !req.user.activeRoles?.includes('accounting')) return res.status(403).json({ success: false, error: 'Formal journal access is not available to cashier accounts' });
        const query = await accountingScope(req, res);
        if (!query) return;
        const requestedStatus = req.query.status || 'posted';
        if (!['pending', 'posted', 'rejected'].includes(requestedStatus)) return res.status(400).json({ success: false, error: 'Invalid journal status filter' });
        query.status = requestedStatus;
        const entries = await JournalEntry.find(query).populate('branch', 'name').populate('createdBy', 'firstName lastName').populate('approvedBy', 'firstName lastName').sort({ entryDate: -1, createdAt: -1 }).limit(500);
        res.json({ success: true, entries });
    } catch (err) { next(err); }
});

router.get('/ledger/reports/:type', async (req, res, next) => {
    try {
        if (!hasPermission(req.user, 'accounting.view')) return deny(res);
        if (req.user.activeRoles?.includes('cashier') && !req.user.activeRoles?.includes('accounting')) return res.status(403).json({ success: false, error: 'Formal financial reports are not available to cashier accounts' });
        if (!['trial-balance', 'income-statement', 'balance-sheet'].includes(req.params.type)) return res.status(400).json({ success: false, error: 'Unknown ledger report' });
        const query = await accountingScope(req, res);
        if (!query) return;
        const reportEndDate = req.query.endDate || new Date().toISOString().slice(0, 10);
        query.entryDate = query.entryDate || {};
        query.entryDate.$lte = new Date(`${reportEndDate}T23:59:59.999Z`);
        if (req.params.type !== 'income-statement') delete query.entryDate.$gte;
        if (req.params.type === 'income-statement' && !query.entryDate?.$gte) {
            const now = new Date(); query.entryDate.$gte = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
        }
        const rows = await JournalEntry.aggregate([
            { $match: query }, { $unwind: '$lines' },
            { $group: { _id: '$lines.account', debit: { $sum: '$lines.debit' }, credit: { $sum: '$lines.credit' } } },
            { $lookup: { from: LedgerAccount.collection.name, localField: '_id', foreignField: '_id', as: 'account' } },
            { $unwind: '$account' },
            { $project: { _id: 0, accountId: '$account._id', code: '$account.code', name: '$account.name', accountType: '$account.type', debit: 1, credit: 1 } },
            { $sort: { code: 1 } }
        ]);
        const income = rows.filter(r => r.accountType === 'income').reduce((sum, r) => sum + r.credit - r.debit, 0);
        const expenses = rows.filter(r => r.accountType === 'expense').reduce((sum, r) => sum + r.debit - r.credit, 0);
        const filtered = req.params.type === 'income-statement' ? rows.filter(r => ['income', 'expense'].includes(r.accountType))
            : req.params.type === 'balance-sheet' ? rows.filter(r => ['asset', 'liability', 'equity'].includes(r.accountType)) : rows;
        const accounts = filtered.map(row => {
            const debitNormal = ['asset', 'expense'].includes(row.accountType);
            const net = debitNormal ? row.debit - row.credit : row.credit - row.debit;
            return { ...row, debitBalance: Math.max(0, net), creditBalance: Math.max(0, -net) };
        });
        if (req.params.type === 'balance-sheet' && Math.abs(income - expenses) >= 0.005) accounts.push({ code: '3900', name: 'Current Earnings', accountType: 'equity', debitBalance: Math.max(0, expenses - income), creditBalance: Math.max(0, income - expenses) });
        const totalDebits = accounts.reduce((sum, row) => sum + row.debitBalance, 0);
        const totalCredits = accounts.reduce((sum, row) => sum + row.creditBalance, 0);
        const inBalance = ['trial-balance', 'balance-sheet'].includes(req.params.type) ? Math.abs(totalDebits - totalCredits) < 0.01 : null;
        const totals = { debits: totalDebits, credits: totalCredits, income, expenses, netIncome: income - expenses, inBalance };
        if (req.query.format === 'csv') {
            const cell = value => `"${String(value ?? '').replace(/"/g, '""')}"`;
            const csv = [['Code','Account','Type','Debit balance','Credit balance'], ...accounts.map(row => [row.code,row.name,row.accountType,row.debitBalance,row.creditBalance])].map(row => row.map(cell).join(',')).join('\r\n');
            res.type('text/csv').set('Content-Disposition', `attachment; filename="${req.params.type}-${reportEndDate}.csv"`).send(csv);
            return;
        }
        res.json({ success: true, reportType: req.params.type, asOf: reportEndDate, accounts, totals });
    } catch (err) { next(err); }
});

router.post('/ledger/journals', async (req, res, next) => {
    try {
        if (!hasPermission(req.user, 'accounting.create')) return deny(res);
        if (req.user.role !== 'employer' && req.user.activeRoles?.includes('cashier') && !req.user.activeRoles?.includes('accounting')) return res.status(403).json({ success: false, error: 'Cashiers cannot create general journal entries' });
        const { branchId, entryDate, memo, reference = '', lines } = req.body;
        if (!branchId || !entryDate || Number.isNaN(Date.parse(entryDate)) || !String(memo || '').trim()) return res.status(400).json({ success: false, error: 'Branch, valid date and memo are required' });
        const branch = await Branch.findOne({ _id: req.user.role === 'employer' ? branchId : req.user.branch, company: req.user.company, isActive: true });
        if (!branch) return res.status(400).json({ success: false, error: 'Select an active branch in your company' });
        const loanLine = (lines || []).some(line => ['1200', '2000'].includes(String(line.accountCode)));
        if (loanLine && !canViewCompanyLoans(req.user)) return res.status(403).json({ success: false, error: 'Employer authorization is required to post loan accounts' });
        await ledgerService.ensureDefaultAccounts(req.user.company);
        const delegated = req.user.role !== 'employer' && (req.user.delegatedPermissions || []).find(p => p.key === 'accounting.create' && p.enabled);
        const status = delegated?.requiresApproval ? 'pending' : 'posted';
        const entry = await ledgerService.createJournalEntry({ company: req.user.company, branch: branch._id, entryDate, memo, reference, lines, createdBy: req.user._id, status, approvedBy: status === 'posted' ? req.user._id : null });
        await audit.log(req, { action: 'LEDGER_JOURNAL_CREATE', entityType: 'JournalEntry', entityId: entry._id, entityName: memo, changes: { after: { totalDebit: entry.totalDebit, status: entry.status } } });
        res.status(201).json({ success: true, entry });
    } catch (err) { if (err.status || err.name === 'ValidationError') return res.status(err.status || 400).json({ success: false, error: err.message }); next(err); }
});

router.put('/ledger/journals/:id/decision', async (req, res, next) => {
    try {
        if (req.user.role !== 'employer' && !hasPermission(req.user, 'accounting.approve')) return deny(res);
        if (!['posted', 'rejected'].includes(req.body.status)) return res.status(400).json({ success: false, error: 'Decision must be posted or rejected' });
        const entry = await JournalEntry.findOne({ _id: req.params.id, company: req.user.company, status: 'pending' });
        if (!entry) return res.status(404).json({ success: false, error: 'Pending journal entry not found' });
        if (req.user.role !== 'employer' && entry.branch.toString() !== req.user.branch.toString()) return deny(res);
        if (entry.createdBy.toString() === req.user._id.toString()) return res.status(403).json({ success: false, error: 'You cannot approve your own journal entry' });
        entry.status = req.body.status; entry.approvedBy = req.user._id; entry.approvedAt = new Date();
        entry.rejectionReason = req.body.status === 'rejected' ? String(req.body.reason || '').slice(0, 500) : '';
        await entry.save();
        await audit.log(req, { action: `LEDGER_JOURNAL_${req.body.status.toUpperCase()}`, entityType: 'JournalEntry', entityId: entry._id, entityName: entry.memo });
        res.json({ success: true, entry });
    } catch (err) { next(err); }
});

// Posted journals are corrected with a compensating entry, never overwritten.
router.post('/ledger/journals/:id/reverse', async (req, res, next) => {
    try {
        if (req.user.role !== 'employer' && !hasPermission(req.user, 'accounting.approve')) return deny(res);
        const result = await ledgerService.reverseJournalEntry({ company: req.user.company, branch: req.user.role === 'employer' ? null : req.user.branch, originalId: req.params.id, reason: req.body.reason, createdBy: req.user._id });
        await audit.log(req, { action: 'LEDGER_JOURNAL_REVERSED', entityType: 'JournalEntry', entityId: result.reversal._id, entityName: result.reversal.memo, changes: { after: { originalId: String(result.original._id), reason: result.reversal.reversalReason } } });
        res.status(201).json({ success: true, original: result.original, reversal: result.reversal });
    } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.post('/ledger/backfill', async (req, res, next) => {
    try {
        if (req.user.role !== 'employer') return deny(res);
        await ledgerService.ensureDefaultAccounts(req.user.company);
        const sourceEntries = await AccountingEntry.find({ company: req.user.company, status: 'approved' }).sort({ date: 1, createdAt: 1 }).limit(5000);
        const result = { examined: sourceEntries.length, posted: 0, alreadyPosted: 0, failed: [] };
        for (const source of sourceEntries) {
            const existing = await JournalEntry.exists({ company: req.user.company, sourceAccountingEntry: source._id });
            if (existing) { result.alreadyPosted++; continue; }
            try { await ledgerService.postAccountingEntry(source, req.user._id); result.posted++; }
            catch (err) { result.failed.push({ entryId: String(source._id), error: err.message }); }
        }
        if (req.body.includeReceipts === true) {
            const receipts = await Receipt.find({ company: req.user.company, status: 'finalized', paymentStatus: 'confirmed' }).sort({ createdAt: 1 }).limit(5000);
            result.receiptsExamined = receipts.length; result.receiptsPosted = 0; result.receiptsAlreadyPosted = 0;
            for (const receipt of receipts) {
                const existing = await JournalEntry.exists({ company: req.user.company, sourceReceipt: receipt._id });
                if (existing) { result.receiptsAlreadyPosted++; continue; }
                try { await ledgerService.postReceipt(receipt); result.receiptsPosted++; }
                catch (err) { result.failed.push({ receiptId: String(receipt._id), error: err.message }); }
            }
        }
        await audit.log(req, { action: 'LEDGER_BACKFILL', entityType: 'JournalEntry', entityName: 'Accounting ledger backfill', changes: { after: { examined: result.examined, posted: result.posted, alreadyPosted: result.alreadyPosted, failed: result.failed.length } } });
        res.json({ success: true, result });
    } catch (err) { next(err); }
});

router.get('/', async (req, res, next) => {
    try {
        if (!hasPermission(req.user, 'accounting.view')) return deny(res);
        const query = { company: req.user.company };
        const allCompanyView = req.user.role === 'employer' || (req.user.delegatedPermissions || []).some(p => p.key === 'accounting.company_view' && p.enabled);
        const loansVisible = canViewCompanyLoans(req.user);
        if (!allCompanyView && loansVisible) query.$or = [{ branch: req.user.branch }, { type: { $in: LOAN_TYPES } }];
        else if (!allCompanyView) query.branch = req.user.branch;
        else if (req.branch) query.branch = req.branch;
        else if (req.query.branchId) {
            const branch = await Branch.findOne({ _id: req.query.branchId, company: req.user.company, isActive: true }).select('_id');
            if (!branch) return res.status(400).json({ success: false, error: 'Branch is not in this company' });
            query.branch = branch._id;
        }
        const isCashier = req.user.role !== 'employer' && req.user.activeRoles?.includes('cashier') && !req.user.activeRoles?.includes('accounting');
        if (isCashier) query.type = { $in: loansVisible ? ['expense', 'credit_sale', 'credit_payment', ...LOAN_TYPES] : ['expense', 'credit_sale', 'credit_payment'] };
        else if (!loansVisible) query.type = { $in: NON_LOAN_TYPES };
        if (req.query.status) query.status = req.query.status;
        if (req.query.startDate || req.query.endDate) {
            query.date = {};
            if (req.query.startDate) query.date.$gte = new Date(req.query.startDate);
            if (req.query.endDate) query.date.$lte = new Date(`${req.query.endDate}T23:59:59.999Z`);
        }
        const entries = await AccountingEntry.find(query).populate('branch', 'name').populate('createdBy', 'firstName lastName').populate('approvedBy', 'firstName lastName').sort({ date: -1, createdAt: -1 }).limit(500);
        const summaryQuery = { ...query, status: 'approved' };
        const [totals = {}] = await AccountingEntry.aggregate([
            { $match: summaryQuery },
            { $group: { _id: null,
                income: { $sum: { $cond: [{ $eq: ['$type', 'income'] }, '$amount', 0] } },
                expenses: { $sum: { $cond: [{ $eq: ['$type', 'expense'] }, '$amount', 0] } },
                creditSale: { $sum: { $cond: [{ $eq: ['$type', 'credit_sale'] }, '$amount', 0] } },
                creditPayment: { $sum: { $cond: [{ $eq: ['$type', 'credit_payment'] }, '$amount', 0] } },
                loanReceived: { $sum: { $cond: [{ $eq: ['$type', 'loan_received'] }, '$amount', 0] } },
                loanRepayment: { $sum: { $cond: [{ $eq: ['$type', 'loan_repayment'] }, '$amount', 0] } },
                loanIssued: { $sum: { $cond: [{ $eq: ['$type', 'loan_issued'] }, '$amount', 0] } },
                loanRecovered: { $sum: { $cond: [{ $eq: ['$type', 'loan_recovered'] }, '$amount', 0] } }
            } }
        ]);
        const receiptQuery = { company: req.user.company, status: 'finalized', paymentStatus: 'confirmed' };
        if (query.branch) receiptQuery.branch = query.branch;
        else if (!allCompanyView) receiptQuery.branch = req.user.branch;
        if (req.query.startDate || req.query.endDate) {
            receiptQuery.createdAt = {};
            if (req.query.startDate) receiptQuery.createdAt.$gte = new Date(req.query.startDate);
            if (req.query.endDate) receiptQuery.createdAt.$lte = new Date(`${req.query.endDate}T23:59:59.999Z`);
        }
        const [receiptTotals = {}] = await Receipt.aggregate([
            { $match: receiptQuery },
            { $group: { _id: null, sales: { $sum: '$totalAmount' } } }
        ]);
        const { income = 0, expenses = 0, creditSale = 0, creditPayment = 0, loanReceived = 0, loanRepayment = 0, loanIssued = 0, loanRecovered = 0 } = totals;
        const sales = Number(receiptTotals.sales || 0);
        const summary = {
            income, sales, expenses,
            balance: income + sales + creditPayment + loanReceived + loanRecovered - expenses - loanRepayment - loanIssued,
            creditReceivable: creditSale - creditPayment
        };
        if (isCashier) {
            summary.pendingExpenses = await AccountingEntry.countDocuments({ ...query, type: 'expense', status: 'pending' });
            if (loansVisible) {
                summary.loansPayable = loanReceived - loanRepayment;
                summary.loansReceivable = loanIssued - loanRecovered;
            }
            res.json({ success: true, entries, summary: { ...summary, ...(loansVisible ? {} : { income: undefined, balance: undefined }) } });
            return;
        }
        if (loansVisible) {
            summary.loansPayable = loanReceived - loanRepayment;
            summary.loansReceivable = loanIssued - loanRecovered;
        }
        res.json({ success: true, entries, summary });
    } catch (err) { next(err); }
});

router.post('/', [
    body('type').isIn(['income', 'expense', 'credit_sale', 'credit_payment', 'loan_received', 'loan_repayment', 'loan_issued', 'loan_recovered']), body('category').trim().notEmpty(),
    body('amount').isFloat({ min: 0.01 }), body('date').isISO8601(), body('branchId').notEmpty()
], async (req, res, next) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) return res.status(400).json({ success: false, error: errors.array()[0].msg });
        if (!hasPermission(req.user, 'accounting.create')) return deny(res);
        const isCashier = req.user.role !== 'employer' && req.user.activeRoles?.includes('cashier') && !req.user.activeRoles?.includes('accounting');
        if (LOAN_TYPES.includes(req.body.type) && !canViewCompanyLoans(req.user)) {
            return res.status(403).json({ success: false, error: 'Company loan access must be granted by an employer' });
        }
        if (isCashier && !['expense', 'credit_sale', 'credit_payment'].includes(req.body.type)) {
            return res.status(403).json({ success: false, error: 'Cashiers may only record customer credit activity and branch expenses' });
        }
        const branchId = req.user.role === 'employer' ? req.body.branchId : req.user.branch;
        const branch = await Branch.findOne({ _id: branchId, company: req.user.company, isActive: true });
        if (!branch) return res.status(400).json({ success: false, error: 'Select an active branch in your company' });
        await ledgerService.assertPeriodOpen(req.user.company, req.body.date);
        const delegated = req.user.role !== 'employer' && (req.user.delegatedPermissions || []).find(p => p.key === 'accounting.create' && p.enabled);
        const needsApproval = isCashier ? req.body.type === 'expense' : !!delegated?.requiresApproval;
        const entry = await AccountingEntry.create({
            company: req.user.company, branch: branch._id, type: req.body.type,
            category: req.body.category, description: req.body.description || '', amount: Number(req.body.amount),
            date: new Date(req.body.date), reference: req.body.reference || '', counterparty: req.body.counterparty || '', createdBy: req.user._id,
            status: needsApproval ? 'pending' : 'approved',
            approvedBy: needsApproval ? null : req.user._id,
            approvedAt: needsApproval ? null : new Date()
        });
        if (entry.status === 'approved') {
            try { await ledgerService.postAccountingEntry(entry, req.user._id); }
            catch (err) { await AccountingEntry.deleteOne({ _id: entry._id }); throw err; }
        }
        await audit.log(req, { action: 'ACCOUNTING_ENTRY_CREATE', entityType: 'AccountingEntry', entityId: entry._id, entityName: `${entry.type}: ${entry.category}`, changes: { after: { amount: entry.amount, status: entry.status } } });
        res.status(201).json({ success: true, entry });
    } catch (err) { next(err); }
});

router.put('/:id/decision', async (req, res, next) => {
    try {
        if (req.user.role !== 'employer' && !hasPermission(req.user, 'accounting.approve')) return deny(res);
        if (!['approved', 'rejected'].includes(req.body.status)) return res.status(400).json({ success: false, error: 'Status must be approved or rejected' });
        const entry = await AccountingEntry.findOne({ _id: req.params.id, company: req.user.company, status: 'pending' });
        if (!entry) return res.status(404).json({ success: false, error: 'Pending entry not found' });
        if (req.user.role !== 'employer' && entry.branch.toString() !== req.user.branch.toString()) return deny(res);
        if (entry.createdBy.toString() === req.user._id.toString()) return res.status(403).json({ success: false, error: 'You cannot approve your own entry' });
        entry.status = req.body.status;
        entry.approvedBy = req.user._id;
        entry.approvedAt = new Date();
        entry.rejectionReason = req.body.status === 'rejected' ? String(req.body.reason || '') : '';
        await entry.save();
        if (entry.status === 'approved') {
            try { await ledgerService.postAccountingEntry(entry, req.user._id); }
            catch (err) {
                entry.status = 'pending'; entry.approvedBy = null; entry.approvedAt = null;
                await entry.save();
                throw err;
            }
        }
        await audit.log(req, { action: `ACCOUNTING_ENTRY_${req.body.status.toUpperCase()}`, entityType: 'AccountingEntry', entityId: entry._id, entityName: `${entry.type}: ${entry.category}` });
        res.json({ success: true, entry });
    } catch (err) { next(err); }
});

module.exports = router;
