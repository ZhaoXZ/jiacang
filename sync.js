'use strict'
let busy=false,version='',access=''
$('#login .brand').innerHTML=$('#logo').innerHTML
const statusText=s=>$('#state').textContent=s
$('#sign').onsubmit=async e=>{
  e.preventDefault()
  if(busy)return
  busy=true
  $('#error').textContent=''
  $('#sign button').textContent='正在同步…'
  try{
    access=$('#pass').value.trim()
    let data=await loadHouse('')
    D=validate(data.house)
    version=data.version
    $('#pass').value=''
    go(0)
    document.body.classList.remove('locked')
    statusText('已同步 ↻')
    if(!D.items.length)toast('可在管理中设置家庭成员或导入离线备份')
  }catch(e){
    access=''
    $('#error').textContent=e.message
  }finally{busy=false;$('#sign button').textContent='登录家藏'}
}
async function refresh(manual=false){
  if(!D||busy||modal.open||document.hidden)return
  busy=true
  try{
    let data=await loadHouse(version)
    if(modal.open)return
    if(data){
      D=validate(data.house)
      version=data.version
      pick=pick.filter(k=>item(k)&&!item(k).kind)
      if(!D.looks.some(l=>l.id===editing))editing=''
      render()
      toast('已同步其他设备的修改')
    }else if(manual)toast('已是最新版本')
    statusText('已同步 ↻')
  }catch(e){statusText('重试同步');if(manual)alert(e.message)}
  finally{busy=false}
}
async function save(next){
  if(busy){alert('正在同步，请稍后再保存。');throw Error('busy')}
  busy=true
  statusText('保存中…')
  try{
    version=await storeHouse(next,version)
    D=next
    statusText('已同步 ↻')
  }catch(e){statusText('重试同步');alert('未能完成操作。'+e.message);throw e}
  finally{busy=false}
}
window.onunhandledrejection=e=>{console.error(e.reason);e.preventDefault()}
document.addEventListener('visibilitychange',()=>refresh())
setInterval(()=>refresh(),60000)
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()})

const repo='https://api.github.com/repos/ZhaoXZ/jiacang-data'
const conflict='其他设备已更新，请关闭编辑框并点击顶部同步后重新编辑。'
async function api(path,options={},raw=false){
  if(!access.startsWith('github_pat_'))throw Error('请使用仅授权给 jiacang-data 的细粒度令牌。')
  let r
  try{
    r=await fetch(repo+path,{...options,cache:'no-store',credentials:'omit',redirect:'error',
      headers:{Authorization:'Bearer '+access,Accept:raw?'application/vnd.github.raw+json':'application/vnd.github+json',
      ...(options.method?{'Content-Type':'application/json'}:{})},signal:AbortSignal.timeout(45000)})
  }catch{throw Error('连接 GitHub 失败，请检查网络后重试。')}
  if([409,422].includes(r.status))throw Error(conflict)
  if([401,403,404].includes(r.status))throw Error('令牌无效、已过期或权限不足。请确认已授权私有库 jiacang-data 的 Contents 读写权限。')
  if(!r.ok)throw Error('GitHub 请求失败（'+r.status+'），请稍后重试。')
  return raw?'data:image/jpeg;base64,'+base64(new Uint8Array(await r.arrayBuffer())):r.json()
}
const put=(name,content,sha)=>api('/contents/'+name,{method:'PUT',body:JSON.stringify({message:'Sync family inventory',content,sha,branch:'main'})})
function base64(bytes){
  let text=''
  for(let i=0;i<bytes.length;i+=8192)text+=String.fromCharCode(...bytes.subarray(i,i+8192))
  return btoa(text)
}
const encode=s=>new TextEncoder().encode(s)
const photos=new Map()
async function loadHouse(previous){
  const meta=await api('')
  if(meta.private!==true)throw Error('数据仓库必须保持私有。')
  const files=await api('/contents?ref=main')
  const file=files.find(f=>f.name==='house.json')
  if(!file)throw Error('未找到家庭清单，请检查私有仓库。')
  if(previous===file.sha)return null
  const result=await api('/contents/house.json?ref=main')
  if(result.sha===previous)return null
  if(!result.content)throw Error('清单体积超出限制，请检查数据文件。')
  const house=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(result.content),c=>c.charCodeAt(0))))
  const pending=house.items.filter(a=>a.image)
  async function fetchImage(){
    while(pending.length){
      const a=pending.pop()
      if(!/^[a-f0-9]{64}$/.test(a.image))throw Error('照片路径不正确。')
      if(!photos.has(a.image)){
        const data=await api('/contents/photos/'+a.image+'.jpg?ref=main',{},true)
        photos.set(a.image,data)
      }
      a.photo=photos.get(a.image)
      delete a.image
    }
  }
  await Promise.all(Array.from({length:4},fetchImage))
  return {house,version:result.sha}
}
async function storeHouse(next,sha){
  validate(JSON.parse(JSON.stringify(next)))
  if(!(await api('')).private)throw Error('数据仓库必须保持私有。')
  const items=[]
  for(const original of next.items){
    const {photo,...a}=original
    if(photo){
      const hash=await crypto.subtle.digest('SHA-256',encode(photo))
      a.image=Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')
      if(!photos.has(a.image)){
        const path='photos/'+a.image+'.jpg'
        try{await put(path,photo.split(',')[1])}
        catch(e){
          if(e.message!==conflict)throw e
          await api('/contents/'+path+'?ref=main')
        }
        photos.set(a.image,photo)
      }
    }
    items.push(a)
  }
  const bytes=encode(JSON.stringify({...next,items}))
  if(bytes.length>1000000)throw Error('清单过大，请缩短备注。')
  const result=await put('house.json',base64(bytes),sha)
  return result.content.sha
}
