/**
 * Receipt Routes
 * Sales can create; cashier/manager/employer can confirm.
 */
const express = require('express');
const router = express.Router();
const { isEnabled } = require('../../../config/featureAvailability');
const { body, validationResult } = require('express-validator');
const { protect, authorizeFunction, authorizeTask } = require('../../../middleware/auth');
const receiptService = require('../../../services/receiptService');
const Receipt = require('../../../models/Receipt');
const Customization = require('../../../models/Customization');
const Company = require('../../../models/company');

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
router.use(protect);

const validate = (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
        return res.status(400).json({ success: false, error: errors.array()[0].msg });
    }
    next();
};

// GET — Sales, Manager, Employer
router.get('/', authorizeTask('receipts.create', 'sales', 'manager', 'cashier'), async (req, res, next) => {
    try { res.json({ success: true, ...(await receiptService.listReceipts(req)) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// Receipt serving queue is visible to every authenticated company user.
router.get('/service-queue', async (req, res, next) => {
    try { res.json({ success: true, ...(await receiptService.listReceiptService(req)) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.get('/:id/eligible-servers', async (req, res, next) => {
    try { res.json({ success: true, ...(await receiptService.listReceiptServers(req, req.params.id)) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.put('/:id/assign-server', [body('employeeId').isMongoId().withMessage('Choose an employee')], validate, async (req, res, next) => {
    try { res.json({ success: true, ...(await receiptService.assignReceiptServer(req, req.params.id, req.body.employeeId)) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.put('/:id/mark-served', async (req, res, next) => {
    try { res.json({ success: true, ...(await receiptService.markReceiptServed(req, req.params.id, req.body.collectedByName)) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.put('/:id/record-pickup', [body('collectedByName').trim().isLength({ min: 2, max: 120 }).withMessage('Enter the name of the person who collected the items')], validate, async (req, res, next) => {
    try { res.json({ success: true, ...(await receiptService.recordReceiptPickup(req, req.params.id, req.body.collectedByName)) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// POST — Sales, Manager, Employer
router.post('/', authorizeTask('receipts.create', 'sales', 'manager'), [
    body('items').isArray({ min: 1 }).withMessage('At least one item'),
    body('paymentMethod').isIn(['cash', 'card', 'bank_transfer', 'mobile_money', 'credit', 'mixed']),
    body('storeId').optional().isMongoId(),
    body('storeLocation').notEmpty().withMessage('Store location required')
], validate, async (req, res, next) => {
    try { res.status(201).json({ success: true, receipt: await receiptService.createReceipt(req, req.body) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.put('/:id', authorizeFunction('sales', 'manager'), async (req, res, next) => {
    try { res.json({ success: true, receipt: await receiptService.updateReceipt(req, req.params.id, req.body) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.get('/price-approvals', authorizeFunction('manager'), async (req, res, next) => {
    try { res.json({ success: true, ...(await receiptService.listPriceApprovals(req)) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// PUT /:id/confirm-payment — Cashier, Manager, Employer
router.put('/:id/confirm-payment', authorizeFunction('cashier', 'manager'), async (req, res, next) => {
    try { res.json({ success: true, receipt: await receiptService.confirmPayment(req, req.params.id, req.body.notes) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// PUT /:id/dispute-payment — Cashier, Manager, Employer
router.put('/:id/dispute-payment', authorizeFunction('cashier', 'manager'), [
    body('reason').notEmpty().withMessage('Reason required')
], validate, async (req, res, next) => {
    try { res.json({ success: true, receipt: await receiptService.disputePayment(req, req.params.id, req.body.reason) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

// PUT /:id/cancel — Sales, Manager, Employer
router.put('/:id/cancel', authorizeFunction('sales', 'manager'), [
    body('reason').notEmpty()
], validate, async (req, res, next) => {
    try { res.json({ success: true, receipt: await receiptService.cancelReceipt(req, req.params.id, req.body.reason) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.post('/:id/refund-request', authorizeFunction('sales', 'manager', 'cashier'), async (req, res, next) => { try { res.status(201).json({ success: true, refund: await receiptService.requestRefund(req, req.params.id, req.body) }); } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); } });
router.put('/:id/refund-approve', authorizeFunction('manager'), async (req, res, next) => { try { res.json({ success: true, refund: await receiptService.approveRefund(req, req.params.id) }); } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); } });
router.put('/:id/refund-confirm-return', authorizeFunction('manager'), async (req, res, next) => { try { res.json({ success: true, refund: await receiptService.confirmRefundReturn(req, req.params.id) }); } catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); } });

// PUT /price-approval/:approvalId/approve — Manager, Employer
router.put('/price-approval/:approvalId/approve', authorizeFunction('manager'), async (req, res, next) => {
    try { res.json({ success: true, approval: await receiptService.approveBelowPrice(req, req.params.approvalId) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.put('/price-approval/:approvalId/reject', authorizeFunction('manager'), [body('reason').trim().notEmpty().withMessage('Reason required')], validate, async (req, res, next) => {
    try { res.json({ success: true, approval: await receiptService.rejectPriceApproval(req, req.params.approvalId, req.body.reason) }); }
    catch (err) { if (err.status) return res.status(err.status).json({ success: false, error: err.message }); next(err); }
});

router.post('/:id/send-whatsapp', protect, async (req, res, next) => {
    try {
        if (!isEnabled('whatsapp')) return res.status(404).json({ success: false, error: 'WhatsApp is temporarily disabled' });
        const receipt = await Receipt.findOne({ _id: req.params.id, company: req.user.company });
        if (!receipt) return res.status(404).json({ success: false, error: 'Receipt not found' });
        if (req.user.role !== 'employer' && receipt.branch.toString() !== req.user.branch.toString()) return res.status(403).json({ success: false, error: 'Not authorized for this branch' });
        if (!receipt.customer?.phone) return res.json({ success: false, message: 'No customer phone on receipt' });
        
        const whatsappService = require('../../../services/whatsappService');
        const result = await whatsappService.sendReceipt(receipt, receipt.customer.phone);
        
        res.json({ 
            success: result.success, 
            message: result.success ? 'Sent via WhatsApp' : (result.error || 'WhatsApp not configured')
        });
    } catch (err) { 
        console.error('[WhatsApp send]', err);
        res.json({ success: false, message: 'WhatsApp error: ' + err.message });
    }
});

router.get('/:id/print', protect, async (req, res, next) => {
    try {
        const Receipt = require('../../../models/Receipt');
        const Customization = require('../../../models/Customization');
        const Company = require('../../../models/company');
        
        const receipt = await Receipt.findOne({ _id: req.params.id, company: req.user.company })
            .populate('items.inventoryItem');
        if (!receipt) return res.status(404).send('Not found');
        if (req.user.role !== 'employer' && receipt.branch.toString() !== req.user.branch.toString()) return res.status(403).send('Not authorized');
        
        const custom = await Customization.getForCompany(req.user.company);
        const tpl = custom.receiptTemplate || {};
        const company = await Company.findById(req.user.company);
        const logo = tpl.logoUrl || company.logo || '';
        const safeLogo = /^\/uploads\/logos\/[\w.-]+$/.test(logo)
            || /^https:\/\//i.test(logo)
            || /^data:image\/(?:png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/i.test(logo)
            ? escapeHtml(logo) : '';
        
        const language = String(req.query.language || 'en').toLowerCase().startsWith('fr') ? 'fr' : 'en';
        const labels = language === 'fr' ? { receipt: 'Reçu', date: 'Date', customer: 'Client', time: 'Heure', phone: 'Téléphone', store: 'Magasin', soldBy: 'Vendeur', payment: 'Paiement', description: 'Description', qty: 'Qté', unitPrice: 'Prix unitaire', total: 'Total', subtotal: 'Sous-total', discount: 'Remise', tax: 'Taxe', includedTax: 'Taxe incluse dans le prix', addedTax: 'Taxe ajoutée', customerSignature: 'Signature du client', sellerSignature: 'Signature du vendeur', print: 'Imprimer le reçu', thanks: 'Merci pour votre achat !' } : { receipt: 'Receipt', date: 'Date', customer: 'Customer', time: 'Time', phone: 'Phone', store: 'Store', soldBy: 'Sold By', payment: 'Payment', description: 'Description', qty: 'Qty', unitPrice: 'Unit Price', total: 'Total', subtotal: 'Subtotal', discount: 'Discount', tax: 'Tax', includedTax: 'Tax included in price', addedTax: 'Tax added', customerSignature: 'Customer Signature', sellerSignature: 'Seller Signature', print: 'Print Receipt', thanks: 'Thank you for your business!' };
        const html = `<!DOCTYPE html><html lang="${language}"><head><title>${escapeHtml(receipt.receiptId)}</title>
        <style>
            body{font-family:Arial,sans-serif;max-width:480px;margin:20px auto;padding:20px;font-size:12px;color:#222}
            .header{display:flex;align-items:center;text-align:left;border-bottom:2px solid #000;padding-bottom:12px;margin-bottom:12px;gap:16px}
            .logo{display:block;width:90px;max-height:90px;object-fit:contain;flex:0 0 90px}
            .company-details{flex:1;min-width:0}
            .company-name{font-size:20px;font-weight:bold;margin:0 0 5px}
            .company-info{font-size:11px;color:#555;margin:2px 0}
            .meta{margin:12px 0;font-size:11px}
            .meta-row{display:flex;justify-content:space-between;margin:3px 0}
            table{width:100%;border-collapse:collapse;margin:12px 0}
            th,td{padding:6px 4px;text-align:left;border-bottom:1px solid #ddd;font-size:11px}
            th{background:#f5f5f5;font-weight:bold}
            .totals{margin-top:8px;padding-top:8px;border-top:1px solid #000}
            .total-row{display:flex;justify-content:space-between;padding:3px 0;font-size:11px}
            .grand-total{font-size:14px;font-weight:bold;margin-top:5px;padding-top:5px;border-top:2px solid #000}
            .signatures{margin-top:50px;display:flex;justify-content:space-between;gap:40px}
            .signature-box{flex:1;text-align:center}
            .signature-line{border-top:1px solid #000;margin-top:40px;padding-top:4px;font-size:10px}
            .footer{text-align:center;margin-top:20px;font-size:11px;color:#555}
            @media print{.no-print{display:none}}
        </style></head><body>
        ${tpl.headerText ? `<p style="text-align:center;margin-bottom:8px">${escapeHtml(tpl.headerText)}</p>` : ''}
        <div class="header">
            ${safeLogo ? `<img src="${safeLogo}" class="logo" alt="Logo"/>` : ''}
            <div class="company-details">
                <div class="company-name">${escapeHtml(company.name)}</div>
                <div class="company-info">${escapeHtml(company.address?.street)} ${escapeHtml(company.address?.city)}</div>
                <div class="company-info">${escapeHtml(company.phone)} | ${escapeHtml(company.email)}</div>
            </div>
        </div>
        
        <div class="meta">
            <div class="meta-row"><span><strong>${labels.receipt}:</strong> ${escapeHtml(receipt.receiptId)}</span><span><strong>${labels.date}:</strong> ${new Date(receipt.createdAt).toLocaleDateString(language)}</span></div>
            <div class="meta-row"><span><strong>${labels.customer}:</strong> ${escapeHtml(receipt.customer?.name || 'Walk-in')}</span><span><strong>${labels.time}:</strong> ${new Date(receipt.createdAt).toLocaleTimeString(language)}</span></div>
            <div class="meta-row"><span><strong>${labels.phone}:</strong> ${escapeHtml(receipt.customer?.phone || '-')}</span><span><strong>${labels.store}:</strong> ${escapeHtml(receipt.storeLocation)}</span></div>
            <div class="meta-row"><span><strong>${labels.soldBy}:</strong> ${escapeHtml(receipt.soldByName)}</span><span><strong>${labels.payment}:</strong> ${escapeHtml((receipt.paymentMethod || '').toUpperCase())}</span></div>
        </div>
        
        <table>
            <thead><tr><th>${labels.description}</th><th style="text-align:center">${labels.qty}</th><th style="text-align:right">${labels.unitPrice}</th><th style="text-align:right">${labels.total}</th></tr></thead>
            <tbody>
                ${receipt.items.map(item => `
                    <tr>
                        <td>${escapeHtml(item.itemName)}<br><small style="color:#888">${escapeHtml(item.itemCode)}</small></td>
                        <td style="text-align:center">${item.cartons ? `${escapeHtml(item.cartons)} carton(s) × ${escapeHtml(item.quantityPerCarton || '')}<br><small>${escapeHtml(item.quantity)} ${escapeHtml(item.unit || '')}</small>` : `${escapeHtml(item.quantity)} ${escapeHtml(item.unit || '')}`}</td>
                        <td style="text-align:right">${(item.unitPrice || 0).toLocaleString()}</td>
                        <td style="text-align:right">${(item.totalPrice || 0).toLocaleString()}</td>
                    </tr>
                `).join('')}
            </tbody>
        </table>
        
        <div class="totals">
            <div class="total-row"><span>${labels.subtotal}:</span><span>${(receipt.subtotal || 0).toLocaleString()}</span></div>
            ${tpl.showDiscount !== false && receipt.totalDiscount > 0 ? `<div class="total-row"><span>${labels.discount}:</span><span>-${(receipt.totalDiscount || 0).toLocaleString()}</span></div>` : ''}
            ${tpl.showTax !== false && (receipt.items || []).some(item => item.taxInclusive && item.tax > 0) ? `<div class="total-row"><span>${labels.includedTax}:</span><span>${(receipt.items || []).reduce((sum, item) => sum + (item.taxInclusive ? Number(item.tax || 0) : 0), 0).toLocaleString()}</span></div>` : ''}
            ${tpl.showTax !== false && (receipt.items || []).some(item => !item.taxInclusive && item.tax > 0) ? `<div class="total-row"><span>${labels.addedTax}:</span><span>${(receipt.items || []).reduce((sum, item) => sum + (!item.taxInclusive ? Number(item.tax || 0) : 0), 0).toLocaleString()}</span></div>` : ''}
            <div class="total-row grand-total"><span>TOTAL:</span><span>${(receipt.totalAmount || 0).toLocaleString()} XAF</span></div>
        </div>
        
        <div class="signatures">
            <div class="signature-box">
                <div class="signature-line">${labels.customerSignature}</div>
            </div>
            <div class="signature-box">
                <div class="signature-line">${labels.sellerSignature}</div>
            </div>
        </div>
        
        <div class="footer">
            ${escapeHtml(tpl.footerText || labels.thanks)}
        </div>
        
        <button class="no-print" onclick="window.print()" style="margin-top:20px;padding:10px 20px;width:100%;cursor:pointer;background:#2563eb;color:white;border:none;border-radius:4px">${labels.print}</button>
        </body></html>`;
        res.send(html);
    } catch (err) { next(err); }
});
module.exports = router;
