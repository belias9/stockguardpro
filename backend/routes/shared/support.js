const express = require('express');
const { body, validationResult } = require('express-validator');
const { protect } = require('../../middleware/auth');
const PlatformWorkspaceRecord = require('../../models/PlatformWorkspaceRecord');

const router = express.Router();
router.use(protect);
router.post('/tickets', [body('title').trim().isLength({ min: 4, max: 180 }), body('body').trim().isLength({ min: 8, max: 4000 }), body('category').optional().isIn(['Account Access','Subscription','Payment','Technical Issue','Bug Report','Feature Request','General Enquiry']), body('priority').optional().isIn(['low','normal','high'])], async (req,res,next) => {
    try {
        const errors = validationResult(req); if (!errors.isEmpty()) return res.status(400).json({ success:false,error:errors.array()[0].msg });
        const ticket = await PlatformWorkspaceRecord.create({ kind:'support_ticket', title:req.body.title, body:req.body.body, status:'open', priority:req.body.priority || 'normal', category:req.body.category || 'General Enquiry', company:req.user.company, visibility:'public', comments:[{authorUser:req.user._id,authorType:'company',body:req.body.body,internal:false}], createdBy:null, updatedBy:null });
        res.status(201).json({ success:true,ticket:{id:ticket._id,title:ticket.title,status:ticket.status,createdAt:ticket.createdAt} });
    } catch(e) { next(e); }
});
router.get('/tickets', async (req,res,next) => {
    try {
        const tickets=await PlatformWorkspaceRecord.find({kind:'support_ticket',company:req.user.company,'comments.0.authorUser':req.user._id}).select('title status priority category comments createdAt updatedAt').sort({updatedAt:-1}).limit(100).lean();
        res.json({success:true,tickets:tickets.map(t=>({...t,comments:(t.comments||[]).filter(c=>!c.internal)}))});
    } catch(e){next(e);}
});
router.post('/tickets/:id/reply', [body('body').trim().isLength({min:2,max:4000})], async (req,res,next)=>{
    try {
        const errors=validationResult(req);if(!errors.isEmpty())return res.status(400).json({success:false,error:errors.array()[0].msg});
        const ticket=await PlatformWorkspaceRecord.findOne({_id:req.params.id,kind:'support_ticket',company:req.user.company,'comments.0.authorUser':req.user._id});
        if(!ticket)return res.status(404).json({success:false,error:'Support ticket not found'});
        if(['resolved','closed'].includes(ticket.status))return res.status(409).json({success:false,error:'This ticket is closed; create another ticket if you need more help'});
        ticket.comments.push({authorUser:req.user._id,authorType:'company',body:req.body.body,internal:false});ticket.status='open';await ticket.save();
        res.json({success:true,message:'Reply added'});
    }catch(e){next(e);}
});
module.exports=router;
