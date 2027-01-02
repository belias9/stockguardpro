const express = require('express');
const { protect, denySensitiveLocalEmployeeAccess } = require('../../middleware/auth');
const leaveService = require('../../services/leaveService');

const router = express.Router();
router.use(protect, denySensitiveLocalEmployeeAccess);

router.get('/', async (req,res,next)=>{
    try { res.json({success:true,...await leaveService.listRequests(req,req.query)}); }
    catch(e){if(e.status)return res.status(e.status).json({success:false,error:e.message});next(e);}
});
router.post('/', async (req,res,next)=>{
    try { const request=await leaveService.createRequest(req,req.body);res.status(201).json({success:true,request,message:'Request submitted for Employer or manager review'}); }
    catch(e){if(e.status)return res.status(e.status).json({success:false,error:e.message});next(e);}
});
router.post('/:id/decision', async (req,res,next)=>{
    try { const request=await leaveService.decideRequest(req,req.params.id,req.body.decision,req.body.note);res.json({success:true,request}); }
    catch(e){if(e.status)return res.status(e.status).json({success:false,error:e.message});next(e);}
});
router.post('/:id/cancel', async (req,res,next)=>{
    try { const request=await leaveService.cancelRequest(req,req.params.id);res.json({success:true,request}); }
    catch(e){if(e.status)return res.status(e.status).json({success:false,error:e.message});next(e);}
});
module.exports=router;
