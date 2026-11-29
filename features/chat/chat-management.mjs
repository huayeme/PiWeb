import { t } from '../../core/i18n.mjs';
export {savedManagement,managementType,initializeManagement as applyManagement} from './session-configuration.mjs';

export async function manageChat(req,res,{management,json,readJson}){
 if(req.method==='GET')return json(res,management.snapshot());
 if(req.method!=='POST')return json(res,{error:t('error.unsupportedAction')},405);
 if(management.busy())return json(res,{error:t('error.stopReplyFirst')},409);
 const data=await readJson(req);
 if(data.action==='compact'){await management.compact();return json(res,{ok:true});}
 if(data.action==='export')return json(res,management.exportData(data.format));
 return json(res,await management.save(data));
}
