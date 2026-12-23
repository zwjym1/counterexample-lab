const fs = {
  readFileSync(): never {
    throw new Error('浏览器端不读取本地文件，预设数据由前端 JSON 直接导入');
  },
};

export default fs;
