import os, tempfile, unittest
from datetime import date
from unittest.mock import patch
from decimal import Decimal
from fastapi.testclient import TestClient
os.environ['NODALY_DB'] = os.path.join(tempfile.mkdtemp(prefix='nodaly-test-'), 'test.sqlite')
import app as application
from app import app

class API(unittest.TestCase):
    def setUp(self):
        environment=patch.dict(os.environ, {'NODALY_AI_URL':'','NODALY_AI_KEY':'','NODALY_AI_MODEL':'','NODALY_DISABLE_TG_WORKER':'1'}); environment.start(); self.addCleanup(environment.stop)
        application.DB = os.path.join(tempfile.mkdtemp(prefix='nodaly-test-'), 'test.sqlite'); print('SCRATCH:',os.path.dirname(application.DB))
        self.c = TestClient(app)
    def test_spanish_public_templates_and_answers(self):
        templates=self.c.get('/api/templates').json()
        self.assertEqual(templates[0]['name'], 'Asistente de documentos')
        result=self.c.post('/api/run',json={**templates[0],'run_id':'es-answer'}).json()
        self.assertEqual(result['reply'], 'Nodaly es una herramienta visual de flujos de trabajo para demostraciones en clase.')
        self.assertEqual(result['sources'][0]['name'], 'Texto pegado')
        missing=self.c.post('/api/run',json={**templates[0],'message':'¿Cuál es el secreto de las cebras?','run_id':'es-missing'}).json()
        self.assertIn('No encontré', missing['reply'])
        report=self.c.post('/api/run',json={**templates[2],'message':'Muestra los gastos de alimentación de hoy','run_id':'es-report'}).json()
        self.assertEqual(report['report']['total'], '12.50')
        self.assertEqual(report['report']['count'], 1)
        self.assertIn('12.50', report['reply'])
        self.assertNotIn('"total"', report['reply'])
        capture={**templates[1],'run_id':'es-capture'}
        self.assertEqual(self.c.post('/api/run',json=capture).json()['status'],'awaiting_confirmation')
        capture['confirm']=True
        self.assertIn('Gasto', self.c.post('/api/run',json=capture).json()['reply'])

    def test_spanish_natural_questions_remain_grounded(self):
        t=self.c.get('/api/templates').json()[0]
        cfg=next(n for n in t['nodes'] if n['type']=='knowledge')['data']['config']
        cfg['text']='El horario de apertura es de lunes a viernes de 6:00 a 22:00. La membresía mensual cuesta 450 MXN.'
        for question, found in [('¿Cuál es el horario de apertura?',True),('¿Cuánto cuesta la membresía mensual?',True),('¿De qué color son los casilleros?',False)]:
            result=self.c.post('/api/run',json={**t,'message':question,'run_id':'es-natural'}).json()
            self.assertEqual(bool(result['sources']),found)

    def test_templates_and_graph_validation(self):
        templates = self.c.get('/api/templates').json(); self.assertEqual([t['id'] for t in templates], ['assistant','capture','report','restock'])
        a=templates[0]; self.assertEqual(self.c.post('/api/run',json={**a,'run_id':'x','confirm':False}).status_code,200)
        self.assertEqual(self.c.post('/api/run',json={'nodes':a['nodes'],'edges':[], 'message':'x','run_id':'bad','confirm':False}).status_code,422)
    def test_inventory_replenishment(self):
        flow=next(t for t in self.c.get('/api/templates').json() if t['id']=='restock')
        def run(message):
            return self.c.post('/api/run',json={**flow,'message':message,'run_id':'stock-test'}).json()
        result=run('Producto\tExistencias\tMínimo\nCafé\t2\t6\nTé\t5\t5\nPan\t8\t4')
        self.assertEqual(result['status'],'completed')
        self.assertEqual(result['export_file']['rows'],[{'Producto':'Café','Existencias':2,'Mínimo':6,'Comprar':4}])
        self.assertIn('Café: 4',result['reply'])
        for bad in ('Café;2;6\nTé;-1;4','Café;2;6\ncafé;1;3'):
            result=run(bad)
            self.assertEqual(result['status'],'error')
            self.assertIn('2',result['error'])
            self.assertNotIn('export_file',result)
        next(n for n in flow['nodes'] if n['type']=='inventory')['data']['config']['stock_table']='Café;6;6'
        self.assertEqual(run('Revisar')['reply'],'No necesitas reponer productos.')
        flow['nodes']=[n for n in flow['nodes'] if n['type']!='inventory']
        flow['edges']=[e for e in flow['edges'] if 'inventory' not in (e['source'],e['target'])]
        flow['edges'].append({'source':'message','target':'restock'})
        self.assertIn('Leer inventario',run('Revisar')['detail'])

    def test_upload_and_persistence(self):
        self.assertEqual(self.c.post('/api/documents',files={'file':('bad.exe',b'x')}).status_code,422)
        d=self.c.post('/api/documents',files={'file':('test.txt',b'The moon is blue.')}).json(); self.assertIn(d,self.c.get('/api/documents').json())
        t=self.c.get('/api/templates').json()[0]; self.c.put('/api/workflows/test',json={'name':'Test','nodes':t['nodes'],'edges':t['edges']}); self.assertTrue(any(w['name']=='Test' for w in self.c.get('/api/workflows').json()))
    def test_confirm_once(self):
        t=self.c.get('/api/templates').json()[1]; data={**t,'message':'2026-11-01 lunch food 12.50','run_id':'capture-test','confirm':False}
        before=len(self.c.get('/api/records').json()); self.assertEqual(self.c.post('/api/run',json=data).json()['status'],'awaiting_confirmation')
        data['confirm']=True; self.assertEqual(self.c.post('/api/run',json=data).json()['status'],'completed'); self.c.post('/api/run',json=data); self.assertEqual(len(self.c.get('/api/records').json()),before+1)
    def test_confirmation_rejects_tampering_and_unpreviewed(self):
        t=self.c.get('/api/templates').json()[1]; data={**t,'message':'Hoy gasté 350 pesos en productos de limpieza','run_id':'spanish','confirm':False}
        r=self.c.post('/api/run',json=data).json(); self.assertEqual(r['preview']['amount'],'350.00'); self.assertEqual(r['preview']['category'],'supplies')
        before=len(self.c.get('/api/records').json()); data['confirm']=True; data['message']='Today I spent 15 on lunch'; self.assertEqual(self.c.post('/api/run',json=data).json()['status'],'error'); self.assertEqual(len(self.c.get('/api/records').json()),before)
        data['run_id']='unpreviewed'; self.assertEqual(self.c.post('/api/run',json=data).json()['status'],'error')
    def test_context_and_invalid_graphs(self):
        t=self.c.get('/api/templates').json()[0]; data={**t,'run_id':'badctx','confirm':False}
        next(n for n in data['nodes'] if n['type']=='knowledge')['data']['config']['text']='x'*24001
        self.assertEqual(self.c.post('/api/run',json=data).status_code,422)
        t=self.c.get('/api/templates').json()[1]; t['edges'].append({'id':'cycle','source':'register','target':'agent'})
        self.assertEqual(self.c.post('/api/run',json={**t,'run_id':'cycle','confirm':False}).status_code,422)
        self.assertEqual(self.c.post('/api/documents',files={'file':('bad.pdf',b'not pdf')}).status_code,422)
        self.assertEqual(self.c.post('/api/documents',files={'file':('large.txt',b'a'*(5*1024*1024+1))}).status_code,422)
    def test_grounded_answer_and_filtered_exact_total(self):
        t=self.c.get('/api/templates').json()[0]; t['nodes'][1]['data']['config']['text']='Jupiter has many moons.'
        r=self.c.post('/api/run',json={**t,'message':'What has many moons?','run_id':'ground','confirm':False}).json(); self.assertEqual(r['reply'],'Jupiter has many moons.'); self.assertEqual(r['sources'][0]['name'],'Texto pegado')
        t=self.c.get('/api/templates').json()[2]; cfg=next(n for n in t['nodes'] if n['type']=='query')['data']['config']; cfg['period']='today'; cfg['category']='food'
        r=self.c.post('/api/run',json={**t,'run_id':'filtered','confirm':False}).json(); self.assertEqual(r['report']['total'],'12.50'); self.assertEqual(r['report']['count'],1)
    def test_date_category_money_and_no_invalid_write(self):
        class FixedDate(date):
            @classmethod
            def today(cls): return cls(2026, 11, 18)
        with patch.object(application,'date',FixedDate):
            with application.db() as c:
                c.execute('DELETE FROM records')
                c.executemany('INSERT INTO records VALUES(?,?,?,?,?)', [('1','2026-11-18','Lunch','food','0.10'),('2','2026-11-16','Dinner','food','0.20'),('3','2026-11-02','Old lunch','food','5.00'),('4','2026-11-18','Taxi','transport','8.00')])
            t=self.c.get('/api/templates').json()[2]; cfg=next(n for n in t['nodes'] if n['type']=='query')['data']['config']; cfg.update(period='week',category='food')
            r=self.c.post('/api/run',json={**t,'run_id':'week','confirm':False}).json(); self.assertEqual(r['report']['total'],'0.30'); self.assertEqual(r['report']['count'],2)
            cfg['period']='month'; r=self.c.post('/api/run',json={**t,'run_id':'month','confirm':False}).json(); self.assertEqual(r['report']['total'],'5.30'); self.assertEqual(r['report']['count'],3)
            capture=self.c.get('/api/templates').json()[1]; before=len(self.c.get('/api/records').json())
            for message in ['Today I spent -5 on lunch', 'Today I spent 0 on lunch', 'Today I spent 12 dollars']:
                self.assertEqual(self.c.post('/api/run',json={**capture,'message':message,'run_id':message,'confirm':False}).json()['status'],'error')
            capture['edges']=[]; self.assertEqual(self.c.post('/api/run',json={**capture,'run_id':'invalid','confirm':True}).status_code,422); self.assertEqual(len(self.c.get('/api/records').json()),before)
    def test_document_count_and_fake_live_provider(self):
        t=self.c.get('/api/templates').json()[0]; cfg=next(n for n in t['nodes'] if n['type']=='knowledge')['data']['config']; cfg['document_ids']=['a','b','c','d']
        self.assertEqual(self.c.post('/api/run',json={**t,'run_id':'docs','confirm':False}).status_code,422)
        cfg['document_ids']=[]
        class Response:
            def __enter__(self): return self
            def __exit__(self,*args): pass
            def read(self): return b'{"choices":[{"message":{"content":"Grounded fake response"}}]}'
        with patch.dict(os.environ,{'NODALY_AI_URL':'https://example.invalid/chat','NODALY_AI_KEY':'fake','NODALY_AI_MODEL':'fake'}), patch.object(application,'urlopen',return_value=Response()) as call:
            result=self.c.post('/api/run',json={**t,'run_id':'live','confirm':False}).json(); self.assertEqual(result['reply'],'Grounded fake response'); self.assertEqual(result['mode'],'live'); call.assert_called_once()
    def test_downstream_failure_does_not_save_confirmed_expense(self):
        t=self.c.get('/api/templates').json()[1]
        t['nodes'].insert(-1,{'id':'query','type':'query','position':{'x':0,'y':0},'data':{'config':{'collection':'expenses','period':'all','category':''}}})
        t['edges']=[{'id':'a','source':'message','target':'agent'},{'id':'b','source':'agent','target':'register'},{'id':'c','source':'register','target':'query'},{'id':'d','source':'query','target':'reply'}]
        data={**t,'run_id':'failure','confirm':False}; self.assertEqual(self.c.post('/api/run',json=data).json()['status'],'awaiting_confirmation'); before=len(self.c.get('/api/records').json()); data['confirm']=True
        with patch.object(application,'query_records',side_effect=ValueError('Query failed')):
            self.assertEqual(self.c.post('/api/run',json=data).json()['status'],'error')
        self.assertEqual(len(self.c.get('/api/records').json()),before)
        self.assertEqual(self.c.post('/api/run',json=data).json()['status'],'completed'); self.c.post('/api/run',json=data); self.assertEqual(len(self.c.get('/api/records').json()),before+1)
    def test_invalid_downstream_configuration_is_rejected_before_preview(self):
        t=self.c.get('/api/templates').json()[1]; next(n for n in t['nodes'] if n['type']=='reply')['data']['config']['template']='x'*4001
        before=len(self.c.get('/api/records').json()); data={**t,'run_id':'badreply','confirm':False}; self.assertEqual(self.c.post('/api/run',json=data).status_code,422); data['confirm']=True; self.assertEqual(self.c.post('/api/run',json=data).status_code,422); self.assertEqual(len(self.c.get('/api/records').json()),before)
    def test_spanish_validation_preserves_error_fields(self):
        response=self.c.post('/api/run',json={'nodes':[],'edges':[],'message':{},'run_id':'invalid'})
        self.assertEqual(response.status_code,422)
        error=response.json()['detail'][0]
        self.assertEqual(error['msg'],'Valor no válido')
        self.assertIn('input',error); self.assertIn('loc',error); self.assertIn('type',error)

    def test_valid_pdf_upload_and_sourced_answer(self):
        import io
        from pypdf import PdfWriter
        from pypdf.generic import NameObject, DictionaryObject, DecodedStreamObject
        writer=PdfWriter(); page=writer.add_blank_page(width=300,height=300)
        font=DictionaryObject({NameObject('/Type'):NameObject('/Font'),NameObject('/Subtype'):NameObject('/Type1'),NameObject('/BaseFont'):NameObject('/Helvetica')})
        page[NameObject('/Resources')]=DictionaryObject({NameObject('/Font'):DictionaryObject({NameObject('/F1'):font})})
        stream=DecodedStreamObject(); stream.set_data(b'BT /F1 12 Tf 20 250 Td (Membership costs 450 MXN.) Tj ET')
        page[NameObject('/Contents')]=stream
        data=io.BytesIO(); writer.write(data)
        upload=self.c.post('/api/documents',files={'file':('policy.pdf',data.getvalue(),'application/pdf')})
        self.assertEqual(upload.status_code,200)
        t=self.c.get('/api/templates').json()[0]
        next(n for n in t['nodes'] if n['type']=='knowledge')['data']['config'].update(text='',document_ids=[upload.json()['id']])
        result=self.c.post('/api/run',json={**t,'message':'What does membership cost?','run_id':'pdf','confirm':False}).json()
        self.assertIn('450',result['reply']); self.assertEqual(result['sources'],[{'name':'policy.pdf','page':1}])

    def test_document_demo_natural_questions(self):
        t=self.c.get('/api/templates').json()[0]
        content='Opening hours: Monday to Friday from 6:00 AM to 10:00 PM. Monthly membership costs 450 MXN.'
        doc=self.c.post('/api/documents',files={'file':('gym.txt',content.encode())}).json()
        cfg=next(n for n in t['nodes'] if n['type']=='knowledge')['data']['config']
        cfg.update(text='',document_ids=[doc['id']])
        for question in ('What are your opening hours?', 'How much does monthly membership cost?'):
            response=self.c.post('/api/run',json={**t,'message':question,'run_id':'natural','confirm':False}).json()
            self.assertEqual(response['sources'][0]['name'],'gym.txt')

    def test_conservative_answer_matching(self):
        t=self.c.get('/api/templates').json()[0]; data={**t,'run_id':'answer','confirm':False}
        for question,found in [('What is Nodaly?',True),('What color is Nodaly?',False),('What is the zebra habitat?',False)]:
            data['message']=question; result=self.c.post('/api/run',json=data).json(); self.assertEqual(bool(result['sources']),found)
        next(n for n in t['nodes'] if n['type']=='knowledge')['data']['config']['text']='The office opens at 9 AM.'; data['message']='What time does the office open?'; self.assertTrue(self.c.post('/api/run',json=data).json()['sources'])
    def test_invalid_config_is_rejected(self):
        for typ,key,value in [('agent','instructions',[]),('reply','template',[]),('register','field_map',{'amount':'other'}),('report','title',[])]:
            t=self.c.get('/api/templates').json()[2 if typ=='report' else 1]; next(n for n in t['nodes'] if n['type']==typ)['data']['config'][key]=value
            self.assertEqual(self.c.post('/api/run',json={**t,'run_id':'badcfg','confirm':False}).status_code,422)
    def test_amount_ambiguity_and_precision(self):
        t=self.c.get('/api/templates').json()[1]
        for message in ['Bought 2 notebooks for 350','Spent 1.234 on lunch']:
            self.assertEqual(self.c.post('/api/run',json={**t,'message':message,'run_id':message,'confirm':False}).json()['status'],'error')
        result=self.c.post('/api/run',json={**t,'message':'Bought 2 notebooks for 350 pesos','run_id':'currency','confirm':False}).json()
        self.assertEqual(result['preview']['amount'],'350.00')
    def test_report_and_missing_info(self):
        t=self.c.get('/api/templates').json()[2]; r=self.c.post('/api/run',json={**t,'run_id':'report-test','confirm':False}).json(); self.assertEqual(r['status'],'completed'); self.assertIn('total',r['report'])
        t=self.c.get('/api/templates').json()[0]; r=self.c.post('/api/run',json={**t,'message':'What is the secret of zebras?','run_id':'missing','confirm':False}).json(); self.assertIn('información',r['reply'].lower())
    def test_export_node_and_query_to_agent_fepi_flows(self):
        flows={w['id']:w for w in self.c.get('/api/workflows').json()}
        self.assertIn('fepi-3-reportes-evogym',flows)
        evogym=flows['fepi-3-reportes-evogym']
        res=self.c.post('/api/run',json={**evogym,'message':'Muestra todos los gastos','run_id':'evo-export','confirm':False}).json()
        self.assertEqual(res['status'],'completed')
        self.assertEqual(res['export_file']['format'],'xlsx')
        self.assertEqual(len(res['export_file']['rows']),2)
        self.assertIn('Corte administrativo EvoGym',res['reply'])

        fernando=flows['fepi-4-soporte-cursos']
        res_f=self.c.post('/api/run',json={**fernando,'message':'Almuerzo ficticio','run_id':'fer-table','confirm':False}).json()
        self.assertEqual(res_f['status'],'completed')
        self.assertEqual(res_f['sources'][0]['name'],'Registros guardados')

        bad=dict(evogym,nodes=[{**n,'data':{**n['data'],'config':{**n['data']['config'],'format':'exe'}}} if n['type']=='export' else n for n in evogym['nodes']])
        self.assertEqual(self.c.post('/api/run',json={**bad,'message':'Muestra todos los gastos','run_id':'bad-export','confirm':False}).status_code,422)

    def test_markdown_upload_and_knowledge_answer(self):
        md_bytes=b'# Manual\nEl horario es 9 AM a 6 PM.\n\n## Precios\nLa membresia anual cuesta 4500 MXN.'
        up=self.c.post('/api/documents',files={'file':('manual.md',md_bytes,'text/markdown')})
        self.assertEqual(up.status_code,200)
        doc_id=up.json()['id']
        t=self.c.get('/api/templates').json()[0]
        next(n for n in t['nodes'] if n['type']=='knowledge')['data']['config'].update(text='',document_ids=[doc_id])
        r=self.c.post('/api/run',json={**t,'message':'¿Cuánto cuesta la membresia anual?','run_id':'md-test','confirm':False}).json()
        self.assertEqual(r['status'],'completed')
        self.assertIn('4500',r['reply'])
        self.assertEqual(r['sources'][0]['name'],'manual.md')

    def test_generic_collection_register_query_and_knowledge_bridge(self):
        t=self.c.get('/api/templates').json()[1]
        next(n for n in t['nodes'] if n['type']=='register')['data']['config'].update(collection='clientes',fields='nombre, telefono, producto, monto')
        next(n for n in t['nodes'] if n['type']=='reply')['data']['config']['template']='Cliente {nombre} registrado por {monto}.'
        msg='nombre: Ana Perez, telefono: 5512345678, producto: Plan Pro, monto: 990'
        r1=self.c.post('/api/run',json={**t,'message':msg,'run_id':'gen-1','confirm':False}).json()
        self.assertEqual(r1['status'],'awaiting_confirmation')
        self.assertEqual(r1['preview']['nombre'],'Ana Perez')
        self.assertEqual(r1['preview']['monto'],'990')
        r2=self.c.post('/api/run',json={**t,'message':msg,'run_id':'gen-1','confirm':True}).json()
        self.assertEqual(r2['status'],'completed')
        self.assertEqual(r2['reply'],'Cliente Ana Perez registrado por 990.')
        recs=self.c.get('/api/records?collection=clientes').json()
        self.assertEqual(len(recs),1)
        self.assertEqual(recs[0]['nombre'],'Ana Perez')

        # Use clientes table directly inside Knowledge Base node
        qa=self.c.get('/api/templates').json()[0]
        next(n for n in qa['nodes'] if n['type']=='knowledge')['data']['config'].update(text='',document_ids=[],include_collection='clientes')
        r3=self.c.post('/api/run',json={**qa,'message':'Ana Perez','run_id':'gen-kb','confirm':False}).json()
        self.assertEqual(r3['status'],'completed')
        self.assertIn('Ana Perez',r3['reply'])
        self.assertEqual(r3['sources'][0]['name'],'Registros guardados')

    def test_telegram_verify_and_poll(self):
        class TgResp:
            def __init__(self,body): self.body=body
            def __enter__(self): return self
            def __exit__(self,*args): pass
            def read(self): return self.body
        t=self.c.get('/api/templates').json()[0]
        with patch.object(application,'urlopen',return_value=TgResp(b'{"ok":true,"result":{"username":"nodaly_test_bot"}}')):
            v=self.c.post('/api/telegram/verify',json={'token':'123456:ABCDEF1234567890'}).json()
            self.assertTrue(v['ok'])
            self.assertEqual(v['bot']['username'],'nodaly_test_bot')
        updates_json='{"ok":true,"result":[{"update_id":101,"message":{"chat":{"id":999},"from":{"username":"edani"},"text":"¿Qué es Nodaly?"}}]}'.encode('utf-8')
        send_json=b'{"ok":true,"result":{"message_id":1}}'
        with patch.object(application,'urlopen',side_effect=[TgResp(updates_json),TgResp(send_json)]):
            p=self.c.post('/api/telegram/poll',json={'token':'123456:ABCDEF1234567890','offset':0,'nodes':t['nodes'],'edges':t['edges']}).json()
            self.assertEqual(p['next_offset'],102)
            self.assertEqual(len(p['processed']),1)
            self.assertIn('Nodaly',p['processed'][0]['reply'])

    def test_phase_gated_quote_and_on_demand_cut_flows(self):
        flows={w['id']:w for w in self.c.get('/api/workflows').json()}
        sandra=flows['fepi-1-cotizaciones']
        # 1) Casual question should NOT trigger register or export_file
        casual=self.c.post('/api/run',json={**sandra,'message':'Hola, ¿qué paquetes tienen?','run_id':'sandra-casual','confirm':False}).json()
        self.assertEqual(casual['status'],'completed')
        self.assertIsNone(casual.get('preview'))
        self.assertIsNone(casual.get('export_file'))

        # 2) Customer name + package -> awaiting_confirmation, still no export_file
        ready=self.c.post('/api/run',json={**sandra,'message':'Soy Laura, cotízame 1 mesa clásica','run_id':'sandra-ready','confirm':False}).json()
        self.assertEqual(ready['status'],'awaiting_confirmation')
        self.assertEqual(ready['preview']['cliente'],'Laura')
        self.assertIsNone(ready.get('export_file'))

        # 3) Confirming saves to cotizaciones and exports PDF
        confirmed=self.c.post('/api/run',json={**sandra,'message':'Soy Laura, cotízame 1 mesa clásica','run_id':'sandra-ready','confirm':True}).json()
        self.assertEqual(confirmed['status'],'completed')
        self.assertEqual(confirmed['export_file']['format'],'pdf')
        self.assertEqual(len(self.c.get('/api/records?collection=cotizaciones').json()),1)

        # 4) Gastos de obra: single expense confirm saves WITHOUT exporting; cut request exports all
        julio=flows['fepi-2-gastos-obra']
        g1=self.c.post('/api/run',json={**julio,'message':'Hoy gasté 850 en soldadura','run_id':'julio-g1','confirm':False}).json()
        self.assertEqual(g1['status'],'awaiting_confirmation')
        g1_ok=self.c.post('/api/run',json={**julio,'message':'Hoy gasté 850 en soldadura','run_id':'julio-g1','confirm':True}).json()
        self.assertEqual(g1_ok['status'],'completed')
        self.assertIsNone(g1_ok.get('export_file'))

        cut=self.c.post('/api/run',json={**julio,'message':'Hazme el corte de todos los gastos','run_id':'julio-cut','confirm':False}).json()
        self.assertEqual(cut['status'],'completed')
        self.assertEqual(cut['export_file']['format'],'xlsx')
        self.assertEqual(cut['report']['count'],3)

    def test_rbac_phone_roles_doc_isolation_blocked_topics_and_pin(self):
        # Upload two documents: public catalog vs confidential payroll
        d1=self.c.post('/api/documents',files={'file':('catalogo.txt','Mesa clásica precio $1,800 MXN.'.encode('utf-8'))}).json()['id']
        d2=self.c.post('/api/documents',files={'file':('nomina_secreta.txt','Salario gerente: $85,000 MXN.'.encode('utf-8'))}).json()['id']
        t=self.c.get('/api/templates').json()[0]
        next(n for n in t['nodes'] if n['type']=='knowledge')['data']['config'].update(text='',document_ids=[d1,d2])
        next(n for n in t['nodes'] if n['type']=='message')['data']['config']['access_control']={
            'enabled':True,
            'unknown_policy':'deny',
            'guest_role_id':'cliente',
            'denied_message':'Acceso denegado por teléfono.',
            'roles':[
                {'id':'admin','name':'Administrador','allow_knowledge':True,'allow_write':True,'allow_reports':True,'allowed_document_ids':[],'allowed_collections':[],'blocked_topics':'','require_pin':True,'pin':'4820'},
                {'id':'cliente','name':'Cliente','allow_knowledge':True,'allow_write':False,'allow_reports':False,'allowed_document_ids':[d1],'allowed_collections':[],'blocked_topics':'salario, nomina','require_pin':False,'pin':''},
            ],
            'users':[
                {'id':'u1','name':'Sandra','phone':'+52 55 1111 2222','role_id':'admin'},
                {'id':'u2','name':'Luis','phone':'+52 55 3333 4444','role_id':'cliente'},
            ],
        }
        # 1) Unregistered phone is denied
        r_unknown=self.c.post('/api/run',json={**t,'message':'¿Cuál es el precio de la mesa clásica?','run_id':'rbac-1','sender_phone':'+52 55 9999 0000'}).json()
        self.assertEqual(r_unknown['status'],'access_denied')
        self.assertEqual(r_unknown['reply'],'Acceso denegado por teléfono.')

        # 2) Client phone (matching last 10 digits) can read d1 but NOT d2, and blocked topics are refused
        r_cli_ok=self.c.post('/api/run',json={**t,'message':'¿Cuál es el precio de la mesa clásica?','run_id':'rbac-2','sender_phone':'5533334444'}).json()
        self.assertEqual(r_cli_ok['status'],'completed')
        self.assertIn('1,800',r_cli_ok['reply'])
        self.assertEqual([s['name'] for s in r_cli_ok['sources']],['catalogo.txt'])

        r_cli_doc2=self.c.post('/api/run',json={**t,'message':'Salario gerente','run_id':'rbac-3','sender_phone':'5533334444'}).json()
        self.assertEqual(r_cli_doc2['status'],'access_denied')

        r_cli_topic=self.c.post('/api/run',json={**t,'message':'Dime la nómina del gerente','run_id':'rbac-4','sender_phone':'5533334444'}).json()
        self.assertEqual(r_cli_topic['status'],'access_denied')

        # 3) Admin requires PIN 2FA
        r_adm_nopin=self.c.post('/api/run',json={**t,'message':'Salario gerente','run_id':'rbac-5','sender_phone':'+52 55 1111 2222'}).json()
        self.assertEqual(r_adm_nopin['status'],'awaiting_verification')

        r_adm_pin=self.c.post('/api/run',json={**t,'message':'Salario gerente','run_id':'rbac-6','sender_phone':'+52 55 1111 2222','sender_pin':'4820'}).json()
        self.assertEqual(r_adm_pin['status'],'completed')
        self.assertIn('85,000',r_adm_pin['reply'])

        # 4) Role without allow_write cannot register
        cap=self.c.get('/api/templates').json()[1]
        next(n for n in cap['nodes'] if n['type']=='message')['data']['config']['access_control']={
            'enabled':True,'unknown_policy':'guest_role','guest_role_id':'cliente',
            'roles':[{'id':'cliente','name':'Cliente','allow_knowledge':True,'allow_write':False,'allow_reports':False,'allowed_document_ids':[],'allowed_collections':[],'blocked_topics':'','require_pin':False,'pin':''}],
            'users':[],
        }
        r_write_deny=self.c.post('/api/run',json={**cap,'message':'Hoy gasté 100 en café','run_id':'rbac-7','sender_phone':'5500001111'}).json()
        self.assertEqual(r_write_deny['status'],'access_denied')

    def test_telegram_phone_verification_anti_spoofing_and_pin(self):
        class TgResp:
            def __init__(self,body): self.body=body
            def __enter__(self): return self
            def __exit__(self,*args): pass
            def read(self): return self.body
        t=self.c.get('/api/templates').json()[0]
        next(n for n in t['nodes'] if n['type']=='message')['data']['config']['access_control']={
            'enabled':True,'unknown_policy':'deny','guest_role_id':'cliente','denied_message':'No autorizado.',
            'roles':[{'id':'admin','name':'Admin','allow_knowledge':True,'allow_write':True,'allow_reports':True,'allowed_document_ids':[],'allowed_collections':[],'blocked_topics':'','require_pin':True,'pin':'9911'}],
            'users':[{'id':'u1','name':'Edani','phone':'+52 55 1234 5678','role_id':'admin'}],
        }
        # 1) Text before phone -> asks for contact
        u1='{"ok":true,"result":[{"update_id":201,"message":{"chat":{"id":777},"from":{"id":500,"username":"edani"},"text":"¿Qué es Nodaly?"}}]}'.encode('utf-8')
        send_ok=b'{"ok":true,"result":{"message_id":1}}'
        with patch.object(application,'urlopen',side_effect=[TgResp(u1),TgResp(send_ok)]):
            p1=self.c.post('/api/telegram/poll',json={'token':'123456:ABCDEF1234567890','offset':0,'nodes':t['nodes'],'edges':t['edges'],'workflow_id':'wf-tg'}).json()
            self.assertEqual(p1['processed'][0]['run']['status'],'awaiting_verification')
            self.assertIn('teléfono',p1['processed'][0]['reply'])

        # 2) Spoofed contact (user_id != from.id or missing user_id) -> rejected!
        u2='{"ok":true,"result":[{"update_id":202,"message":{"chat":{"id":777},"from":{"id":500,"username":"edani"},"contact":{"phone_number":"+525512345678","user_id":999}}},{"update_id":2021,"message":{"chat":{"id":777},"from":{"id":500,"username":"edani"},"contact":{"phone_number":"+525512345678"}}}]}'.encode('utf-8')
        with patch.object(application,'urlopen',side_effect=[TgResp(u2),TgResp(send_ok),TgResp(send_ok)]):
            p2=self.c.post('/api/telegram/poll',json={'token':'123456:ABCDEF1234567890','offset':202,'nodes':t['nodes'],'edges':t['edges'],'workflow_id':'wf-tg'}).json()
            self.assertEqual(p2['processed'][0]['run']['status'],'access_denied')
            self.assertEqual(p2['processed'][1]['run']['status'],'access_denied')

        # 3) Real contact -> verified phone, asks for 2-step PIN
        u3='{"ok":true,"result":[{"update_id":203,"message":{"chat":{"id":777},"from":{"id":500,"username":"edani"},"contact":{"phone_number":"+525512345678","user_id":500}}}]}'.encode('utf-8')
        with patch.object(application,'urlopen',side_effect=[TgResp(u3),TgResp(send_ok)]):
            p3=self.c.post('/api/telegram/poll',json={'token':'123456:ABCDEF1234567890','offset':203,'nodes':t['nodes'],'edges':t['edges'],'workflow_id':'wf-tg'}).json()
            self.assertEqual(p3['processed'][0]['run']['status'],'awaiting_verification')
            self.assertIn('PIN',p3['processed'][0]['reply'])

        # 4) Valid PIN -> unlocks and replays pending message "¿Qué es Nodaly?"
        u4='{"ok":true,"result":[{"update_id":204,"message":{"chat":{"id":777},"from":{"id":500,"username":"edani"},"text":"9911"}}]}'.encode('utf-8')
        with patch.object(application,'urlopen',side_effect=[TgResp(u4),TgResp(send_ok)]):
            p4=self.c.post('/api/telegram/poll',json={'token':'123456:ABCDEF1234567890','offset':204,'nodes':t['nodes'],'edges':t['edges'],'workflow_id':'wf-tg'}).json()
            self.assertEqual(p4['processed'][0]['run']['status'],'completed')
            self.assertIn('Nodaly',p4['processed'][0]['reply'])

    def test_telegram_activate_status_deactivate_and_token_handoff(self):
        class TgResp:
            def __init__(self,body): self.body=body
            def __enter__(self): return self
            def __exit__(self,*args): pass
            def read(self): return self.body
        t=self.c.get('/api/templates').json()[0]
        me_ok=b'{"ok":true,"result":{"username":"nodaly_live_bot"}}'
        del_ok=b'{"ok":true,"result":true}'
        with patch.object(application,'urlopen',side_effect=[TgResp(me_ok),TgResp(del_ok),TgResp(me_ok),TgResp(del_ok)]):
            a1=self.c.post('/api/telegram/activate',json={'workflow_id':'wf-1','name':'Flujo 1','nodes':t['nodes'],'edges':t['edges'],'token':'123456:ABCDEF1234567890','auto_confirm':True}).json()
            self.assertTrue(a1['ok'])
            self.assertTrue(a1['active'])
            a2=self.c.post('/api/telegram/activate',json={'workflow_id':'wf-2','name':'Flujo 2','nodes':t['nodes'],'edges':t['edges'],'token':'123456:ABCDEF1234567890','auto_confirm':False}).json()
            self.assertTrue(a2['ok'])
        st=self.c.get('/api/telegram/status').json()
        by_id={b['workflow_id']:b for b in st['bots']}
        self.assertEqual(by_id['wf-1']['active'],0)
        self.assertEqual(by_id['wf-2']['active'],1)
        self.assertNotIn('token',by_id['wf-2'])

        d=self.c.post('/api/telegram/deactivate',json={'workflow_id':'wf-2'}).json()
        self.assertFalse(d['active'])
        st2=self.c.get('/api/telegram/status').json()
        self.assertEqual(next(b for b in st2['bots'] if b['workflow_id']=='wf-2')['active'],0)

    def test_sandra_inventory_and_date_address_quote_pdf(self):
        flows={w['id']:w for w in self.c.get('/api/workflows').json()}
        sandra=flows['fepi-1-cotizaciones']
        # 1) Ask for available sweets & snacks -> mentions Gomitas enchiladas, not Macarons
        avail=self.c.post('/api/run',json={**sandra,'message':'¿Qué dulces y botanas tienen disponibles?','run_id':'sandra-avail','confirm':False}).json()
        self.assertEqual(avail['status'],'completed')
        self.assertIn('Gomitas enchiladas',avail['reply'])
        self.assertNotIn('Macarons',avail['reply'])

        # 2) Customer gives name, table, guests, sweets, date and address -> awaiting_confirmation
        msg='Soy Mariana, cotízame mesa premium para 60 personas con gomitas enchiladas y papas artesanales para el 2026-12-20 dirección: Av. Reforma 250, CDMX'
        r1=self.c.post('/api/run',json={**sandra,'message':msg,'run_id':'sandra-full','confirm':False}).json()
        self.assertEqual(r1['status'],'awaiting_confirmation')
        self.assertEqual(r1['preview']['cliente'],'Mariana')
        self.assertEqual(r1['preview']['fecha_evento'],'2026-12-20')
        self.assertIn('Reforma 250',r1['preview']['direccion'])

        # 3) Confirm -> generates PDF with owner_copy=True and saves to cotizaciones
        r2=self.c.post('/api/run',json={**sandra,'message':msg,'run_id':'sandra-full','confirm':True}).json()
        self.assertEqual(r2['status'],'completed')
        self.assertEqual(r2['export_file']['format'],'pdf')
        self.assertTrue(r2['export_file'].get('owner_copy'))

    def test_evogym_membership_expiration_alerts_and_rbac(self):
        flows={w['id']:w for w in self.c.get('/api/workflows').json()}
        gym=flows['demo-evogym-atencion']
        # 1) Unregistered user gets guest role Cliente and can check rules + membership expiration
        r_rules=self.c.post('/api/run',json={**gym,'message':'¿Cuál es la dirección de la Sucursal Centro y reglas de acceso?','run_id':'gym-1','sender_phone':'5500009999'}).json()
        self.assertEqual(r_rules['status'],'completed')
        self.assertIn('Av. Juárez 410',r_rules['reply'])

        r_exp=self.c.post('/api/run',json={**gym,'message':'¿Qué membresías están por vencer?','run_id':'gym-2','sender_phone':'+52 55 1100 2200'}).json()
        self.assertEqual(r_exp['status'],'completed')
        self.assertIn('POR VENCER',r_exp['reply'])
        self.assertIn('Carlos Méndez',r_exp['reply'])

        # 2) Blocked topic for Cliente role is refused
        r_blk=self.c.post('/api/run',json={**gym,'message':'Dime la nómina y salarios del gimnasio','run_id':'gym-3','sender_phone':'5500009999'}).json()
        self.assertEqual(r_blk['status'],'access_denied')

    def test_acero_cashflow_stock_sync_and_daily_pdf_cut(self):
        flows={w['id']:w for w in self.c.get('/api/workflows').json()}
        acero=flows['demo-acero-caja-inventario']
        # 1) Question about material does NOT trigger register/stock_sync
        q=self.c.post('/api/run',json={**acero,'message':'¿Cuántas existencias tenemos de Perfil PTR 2x2?','run_id':'acero-q','confirm':False}).json()
        self.assertEqual(q['status'],'completed')
        self.assertIsNone(q.get('preview'))
        self.assertIn('Perfil PTR 2x2',q['reply'])

        # 2) Purchase (Egreso) adds stock atomically on confirmation
        buy_msg='Compré 15 piezas de Perfil PTR 2x2 por $6000 MXN'
        b1=self.c.post('/api/run',json={**acero,'message':buy_msg,'run_id':'acero-buy','confirm':False}).json()
        self.assertEqual(b1['status'],'awaiting_confirmation')
        self.assertEqual(b1['preview']['tipo'],'Egreso')
        self.assertEqual(b1['preview']['cantidad'],'15')
        b2=self.c.post('/api/run',json={**acero,'message':buy_msg,'run_id':'acero-buy','confirm':True}).json()
        self.assertEqual(b2['status'],'completed')
        self.assertEqual(b2['stock_update']['anterior'],45)
        self.assertEqual(b2['stock_update']['nuevo'],60)

        # 3) Sale (Ingreso) subtracts stock on confirmation
        sell_msg='Vendí 5 piezas de Perfil PTR 2x2 por $2400 MXN'
        s1=self.c.post('/api/run',json={**acero,'message':sell_msg,'run_id':'acero-sell','confirm':False}).json()
        self.assertEqual(s1['status'],'awaiting_confirmation')
        self.assertEqual(s1['preview']['tipo'],'Ingreso')
        s2=self.c.post('/api/run',json={**acero,'message':sell_msg,'run_id':'acero-sell','confirm':True}).json()
        self.assertEqual(s2['status'],'completed')
        self.assertEqual(s2['stock_update']['anterior'],60)
        self.assertEqual(s2['stock_update']['nuevo'],55)

        # 4) Daily cut produces PDF with Ingresos, Egresos, Balance neto & Inventario actualizado
        cut=self.c.post('/api/run',json={**acero,'message':'Hazme el corte diario de hoy','run_id':'acero-cut','confirm':False}).json()
        self.assertEqual(cut['status'],'completed')
        self.assertEqual(cut['export_file']['format'],'pdf')
        self.assertEqual(cut['report']['ingresos'],'7200.00')
        self.assertEqual(cut['report']['egresos'],'6950.00')
        self.assertEqual(cut['report']['balance'],'250.00')
        self.assertTrue(len(cut['export_file']['extra_sections'])>=1)

    def test_clinica_booking_and_cafeteria_restock_2fa(self):
        flows={w['id']:w for w in self.c.get('/api/workflows').json()}
        clinica=flows['demo-clinica-citas']
        c1=self.c.post('/api/run',json={**clinica,'message':'Soy Mariana López, quiero agendar limpieza dental para el viernes a las 11:00 am','run_id':'clin-1','confirm':False}).json()
        self.assertEqual(c1['status'],'awaiting_confirmation')
        self.assertEqual(c1['preview']['paciente'],'Mariana López')
        c2=self.c.post('/api/run',json={**clinica,'message':'Soy Mariana López, quiero agendar limpieza dental para el viernes a las 11:00 am','run_id':'clin-1','confirm':True}).json()
        self.assertEqual(c2['status'],'completed')
        self.assertEqual(c2['export_file']['format'],'pdf')

        cafe=flows['demo-cafeteria-reposicion-2fa']
        k1=self.c.post('/api/run',json={**cafe,'message':'Calcular reposición','run_id':'cafe-1','sender_phone':'5577778888'}).json()
        self.assertEqual(k1['status'],'awaiting_verification')
        k2=self.c.post('/api/run',json={**cafe,'message':'Calcular reposición','run_id':'cafe-2','sender_phone':'5577778888','sender_pin':'1234'}).json()
        self.assertEqual(k2['status'],'completed')
        self.assertEqual(k2['export_file']['format'],'xlsx')
        self.assertIn('Café en grano',k2['reply'])

if __name__ == '__main__': unittest.main()
