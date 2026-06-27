"use server";

export const getData = async (url: string): Promise<unknown> => {
    try {
        const response = await fetch(url);
        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }
        const data = await response.json();
        return data;
    } catch (error) {
        console.error('Error fetching data:', error);
        throw error;
    }
};

export const sendData = async (url: string, data: unknown): Promise<unknown> => {
    try {
        const response = await fetch(`${process.env.NEXT_PUBLIC_BASE_URL}${url}`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify(data)
        });
        // console.log(data, url, "response1234");
        const text = await response.text();
        if (!response.ok) {
            console.error("Server error:", text);
            throw new Error(`Server responded with ${response.status}`);
          }
      
          return text ? JSON.parse(text) : null;
    } catch (error) {
        console.error('Error sending data:', error);
        throw error;
    }
};