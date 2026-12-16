import React, {memo, useEffect, useId, useRef, useState} from 'react';
import {api} from './api';
import {Button, Field, Modal, Select} from './components';
import {toolNames} from './DrawingFavoritesBar';
import {setCachedDrawingTemplates} from './DrawingContextMenu';
import {extractColorOpacity, previewDrawingOnCanvas} from './replayDrawingVisuals';

const endpoint = '/backtesting/drawing-templates';
const tabs = ['Style', 'Text', 'Coordinates', 'Visibility'];
const bands = [['s','Seconds'], ['1','1–4m'], ['5','5–14m'], ['15','15–59m'], ['60','1–3h'],
  ['240','4h+'], ['D','Daily'], ['W','Weekly'], ['M','Monthly']];
const fontSizes = [['tiny','10'],['small','12'],['normal','14'],['large','18'],['huge','24'],['auto','Auto']];
const choices = values => values.map(([value,label])=>({value,label}));
const colorValue = (value, fallback) => {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (/^#[\da-f]{6}$/i.test(trimmed)) return trimmed;
  if (/^#[\da-f]{8}$/i.test(trimmed)) return trimmed.slice(0, 7);
  return fallback;
};

function utcInput(time) {
  return new Date(time).toISOString().replace('Z','');
}

function parseEditorAnchors(points, originals) {
  return points.map(({time, price}, index) => {
    const original = originals[index];
    return {
      time: time === utcInput(original.time) ? original.time : Date.parse(time + 'Z'),
      price: price.trim() ? Number(price) : NaN,
    };
  });
}

export default memo(function DrawingActions({chart, id, onClose, initialTab='Text', initialTemplate=''}) {
  const initialRef = useRef(null);
  const dirtyRef = useRef(false);
  const committedRef = useRef(false);
  const textInputRef = useRef(null);
  const templateInputRef = useRef(null);
  const [editor, setEditor] = useState(() => {
    const drawing = chart.drawings.all().find(item=>item.id===id);
    if (!drawing) return null;
    initialRef.current = {
      style: {...drawing.style},
      text: drawing.text ? {...drawing.text} : {},
      anchors: drawing.anchors.map(({time, price}) => ({time, price})),
      showOn: Array.isArray(drawing.showOn) ? [...drawing.showOn] : undefined,
      visible: drawing.visible !== false,
      locked: Boolean(drawing.locked),
    };
    const initialStyle = {...drawing.style};
    if (drawing.type === 'box' && initialStyle.fillOpacity == null) {
      initialStyle.fillOpacity = extractColorOpacity(initialStyle.fillColor, 0.2);
    }
    return {...drawing, style:initialStyle, text:{...drawing.text},
      points:drawing.anchors.map(({time,price})=>({time:utcInput(time),price:String(price)}))};
  });
  const [tab, setTab] = useState(initialTab);
  const [templates, setTemplates] = useState([]);
  const [template, setTemplate] = useState(initialTemplate);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const tabId = useId();

  useEffect(()=>{
    const controller = new AbortController();
    api(endpoint,{signal:controller.signal}).then(list=>{
      setCachedDrawingTemplates(list);
      setTemplates(list);
    }).catch(failure=>{
      if(!controller.signal.aborted)setError(failure.message);
    });
    return ()=>controller.abort();
  },[]);

  useEffect(()=>{
    if (!editor || !dirtyRef.current) return;
    const anchors = parseEditorAnchors(editor.points, editor.anchors);
    const anchorsValid = anchors.every(point => Number.isFinite(point.time) && Number.isFinite(point.price));
    previewDrawingOnCanvas(chart, id, {
      style: editor.style,
      text: editor.text,
      anchors: anchorsValid ? anchors : initialRef.current?.anchors,
      showOn: editor.showOn,
      visible: editor.visible,
      locked: editor.locked,
    });
  }, [chart, id, editor]);

  useEffect(() => () => {
    if (dirtyRef.current && !committedRef.current && initialRef.current) {
      previewDrawingOnCanvas(chart, id, initialRef.current);
    }
  }, [chart, id]);

  useEffect(() => {
    if (initialTemplate === 'save') {
      templateInputRef.current?.focus();
    } else if (initialTab === 'Text') {
      const el = textInputRef.current;
      if (el) {
        el.focus();
        el.select();
      }
    }
  }, [initialTab, initialTemplate]);

  if (!editor) return null;
  const edit = patch=>{dirtyRef.current=true;setEditor(current=>({...current,...patch}))};
  const style = patch=>{dirtyRef.current=true;setEditor(current=>({...current,style:{...current.style,...patch}}))};
  const text = patch=>{dirtyRef.current=true;setEditor(current=>({...current,text:{...current.text,...patch}}))};
  const appearance = {style:editor.style,text:editor.text};

  function chooseTemplate(value) {
    setTemplate(value);
    setError('');
    if(value==='default'){
      const defaults=chart.drawings.toolDefaults()[editor.type];
      if(defaults) edit({style:{...editor.style,...defaults.style},text:{...defaults.text}});
      else setError('Save a default style for this tool first.');
    } else {
      const saved=templates.find(item=>item.id===value);
      if(saved)edit({style:{...editor.style,...saved.style},text:{...saved.text}});
    }
  }

  async function changeTemplate(method){
    setBusy(true);
    setError('');
    try {
      const path=method==='POST'?endpoint:endpoint+'/'+template;
      const body=method==='POST'?{name:name.trim(),type:editor.type,...appearance}:
        method==='PATCH'?{name:name.trim()}:undefined;
      const updated=await api(path,{method,body});
      setCachedDrawingTemplates(updated);
      setTemplates(updated);
      setTemplate('');
      setName('');
    } catch(failure){setError(failure.message)}
    finally{setBusy(false)}
  }

  function commitAndClose(event){
    event?.preventDefault?.();
    const anchors = parseEditorAnchors(editor.points, editor.anchors);
    if(anchors.some(point=>!Number.isFinite(point.time)||!Number.isFinite(point.price))){
      setError('Enter a valid UTC time and price for each point.');
      setTab('Coordinates');
      return;
    }
    committedRef.current = true;
    if (dirtyRef.current) {
      chart.drawings.update(id,{...appearance,anchors,showOn:editor.showOn,visible:editor.visible,locked:editor.locked});
    }
    onClose();
  }

  function cancelAndClose(){
    committedRef.current = true;
    if (dirtyRef.current && initialRef.current) {
      previewDrawingOnCanvas(chart, id, initialRef.current);
    }
    onClose();
  }

  return <Modal title={toolNames[editor.type] || 'Drawing'} className="bt-drawing-modal" onClose={cancelAndClose} onBackdropClick={commitAndClose}>
    <form onSubmit={commitAndClose}>
      <div className="bt-drawing-tabs" role="tablist" aria-label="Drawing settings">
        {tabs.map((label,index)=><button key={label} type="button" role="tab" id={tabId+index}
          aria-selected={tab===label} aria-controls={tabId+'panel'} tabIndex={tab===label?0:-1}
          onClick={()=>setTab(label)} onKeyDown={event=>{
            if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
            event.preventDefault();
            const next=event.key==='Home'?0:event.key==='End'?tabs.length-1:
              (index+tabs.length+(event.key==='ArrowRight'?1:-1))%tabs.length;
            setTab(tabs[next]);document.getElementById(tabId+next)?.focus();
          }}>{label}</button>)}
      </div>
      <div className="bt-drawing-editor" id={tabId+'panel'} role="tabpanel" aria-labelledby={tabId+tabs.indexOf(tab)}>
        {tab==='Style'&&<>
          {editor.type==='box'&&<label><input type="checkbox" checked={editor.style.borderVisible!==false} onChange={e=>style({borderVisible:e.target.checked})}/> Show border</label>}
          <div className="bt-drawing-fields">
            <Field label="Line color"><input type="color" disabled={editor.type==='box'&&editor.style.borderVisible===false} value={colorValue(editor.style.lineColor,'#3c5554')} onChange={e=>style({lineColor:e.target.value})}/></Field>
            <Field label="Line width"><input type="number" min="1" max="10" disabled={editor.type==='box'&&editor.style.borderVisible===false} value={editor.style.lineWidth??1} onChange={e=>style({lineWidth:e.target.valueAsNumber || 1})}/></Field>
            <Select label="Line style" disabled={editor.type==='box'&&editor.style.borderVisible===false} values={choices([['solid','Solid'],['dashed','Dashed'],['dotted','Dotted']])} value={editor.style.lineStyle||'solid'} onChange={e=>style({lineStyle:e.target.value})}/>
          </div>
          {editor.type==='box'&&<>
            <div className="bt-drawing-fields">
              <Field label="Fill color"><input type="color" value={colorValue(editor.style.fillColor,'#38bdf8')} onChange={e=>style({fillColor:e.target.value})}/></Field>
              <Field label="Fill opacity"><input type="range" min="0" max="1" step=".05" value={editor.style.fillOpacity??.2} onChange={e=>style({fillOpacity:e.target.valueAsNumber})}/></Field>
            </div>
            <label><input type="checkbox" checked={Boolean(editor.style.midline)} onChange={e=>style({midline:e.target.checked,midlineStyle:editor.style.midlineStyle||'dashed'})}/> 50% midline</label>
            {editor.style.midline&&<div className="bt-drawing-fields">
              <Field label="Midline color"><input type="color" value={colorValue(editor.style.midlineColor||editor.style.lineColor,'#475569')} onChange={e=>style({midlineColor:e.target.value})}/></Field>
              <Select label="Midline style" values={choices([['dashed','Dashed'],['dotted','Dotted'],['solid','Solid']])} value={editor.style.midlineStyle||'dashed'} onChange={e=>style({midlineStyle:e.target.value})}/>
            </div>}
          </>}
          <label><input type="checkbox" checked={!!editor.locked} onChange={e=>edit({locked:e.target.checked})}/> Lock drawing</label>
        </>}
        {tab==='Text'&&<>
          <div className="bt-drawing-fields bt-drawing-text-bar">
            <Field label="Text color" className="bt-drawing-swatch"><input type="color" value={colorValue(editor.text.color,'#3c5554')} onChange={e=>text({color:e.target.value})}/></Field>
            <Select label="Font size" values={choices(fontSizes)} value={editor.text.size||'normal'} onChange={e=>text({size:e.target.value})}/>
            <div className="bt-drawing-format">
              <Button type="button" aria-label="Bold" aria-pressed={!!editor.text.bold} onClick={()=>text({bold:!editor.text.bold})}><b>B</b></Button>
              <Button type="button" aria-label="Italic" aria-pressed={!!editor.text.italic} onClick={()=>text({italic:!editor.text.italic})}><i>I</i></Button>
            </div>
          </div>
          <Field label="Drawing text" className="bt-drawing-textarea-field"><textarea ref={textInputRef} rows={3} maxLength={500} value={editor.text.value||''} placeholder="Add text" onChange={e=>text({value:e.target.value})} onKeyDown={e=>{if((e.metaKey||e.ctrlKey)&&e.key==='Enter')commitAndClose(e)}}/></Field>
          <div className="bt-drawing-fields bt-drawing-align-row">
            <span className="bt-drawing-align-label" aria-hidden="true">Text alignment</span>
            <Select label="Vertical alignment" values={choices([['top','Top'],['center','Middle'],['bottom','Bottom']])}
              value={editor.type==='box'?editor.text.vAlign||'center':({above:'top',below:'bottom'}[editor.text.side]||'center')}
              onChange={e=>text({vAlign:e.target.value,side:{top:'above',bottom:'below'}[e.target.value]})}/>
            <Select label="Horizontal alignment" values={choices([['left','Left'],['center','Center'],['right','Right']])} value={editor.text.hAlign||({start:'left',end:'right'}[editor.text.place]||'center')}
              onChange={e=>text({hAlign:e.target.value,place:{left:'start',right:'end'}[e.target.value]||'middle'})}/>
          </div>
        </>}
        {tab==='Coordinates'&&editor.points.map((point,index)=><div className="bt-drawing-fields" key={index}>
          {['time','price'].map(field=><Field key={field} label={`Point ${index+1} ${field==='time'?'time (UTC)':'price'}`}>
            <input type={field==='time'?'datetime-local':'number'} step={field==='time'?'.001':'any'} value={point[field]} onChange={e=>edit({points:editor.points.map((item,i)=>i===index?{...item,[field]:e.target.value}:item)})}/>
          </Field>)}
        </div>)}
        {tab==='Visibility'&&<>
          <label><input type="checkbox" checked={editor.visible!==false} onChange={e=>edit({visible:e.target.checked})}/> Visible drawing</label>
          <label><input type="checkbox" checked={!editor.showOn} onChange={e=>edit({showOn:e.target.checked?undefined:bands.map(([value])=>value)})}/> All timeframes</label>
          {editor.showOn&&<div className="bt-drawing-bands">{bands.map(([value,label])=><label key={value}>
            <input type="checkbox" checked={editor.showOn.includes(value)} onChange={e=>edit({showOn:e.target.checked?[...editor.showOn,value]:editor.showOn.filter(item=>item!==value)})}/>{label}
          </label>)}</div>}
        </>}
      </div>
      {(template==='save'||templates.some(item=>item.id===template))&&<div className="bt-drawing-fields bt-template-name"><Field label="Template name"><input ref={templateInputRef} maxLength={80} value={name} onChange={e=>setName(e.target.value)}/></Field>
        <Button type="button" busy={busy} disabled={!name.trim()} onClick={()=>changeTemplate(template==='save'?'POST':'PATCH')}>{template==='save'?'Save template':'Rename template'}</Button>
        {template!=='save'&&<Button type="button" disabled={busy} onClick={()=>changeTemplate('DELETE')}>Delete template</Button>}</div>}
      {error&&<p role="alert">{error}</p>}
      <footer className="bt-drawing-footer">
        <Select label="Template" value={template} values={[
          {value:'',label:'Template'}, {value:'save',label:'Save as…'}, {value:'set-default',label:'Save as tool default'},
          {value:'default',label:'Apply tool default'}, ...templates.filter(item=>item.type===editor.type).map(item=>({value:item.id,label:item.name})),
        ]} onChange={e=>{
          if(e.target.value==='set-default'){
            chart.drawings.setToolDefaults({...chart.drawings.toolDefaults(),[editor.type]:appearance});
            setTemplate('');
            setError('');
          }else chooseTemplate(e.target.value);
        }}/>
        <div className="settings-actions"><Button type="button" onClick={cancelAndClose}>Cancel</Button><Button type="submit" variant="primary">OK</Button></div>
      </footer>
    </form>
  </Modal>;
});
