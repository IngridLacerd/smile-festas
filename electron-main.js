const {app,BrowserWindow}=require('electron');
app.whenReady().then(()=>{process.env.SMILE_DADOS=app.getPath('userData');require('./server.js');
new BrowserWindow({width:1280,height:800,autoHideMenuBar:true}).loadURL('http://localhost:3000')});
app.on('window-all-closed',()=>app.quit());
